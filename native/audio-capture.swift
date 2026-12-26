// audio-capture: records microphone (left) and system audio (right) into a
// 16 kHz, 16-bit, stereo WAV file.
//
//   audio-capture record --output <file.wav>   (stop: "stop" on stdin, stdin EOF, SIGINT, SIGTERM)
//   audio-capture check                        permission status, records nothing
//   audio-capture request                      asks macOS for both permissions
//   audio-capture selftest --output <file.wav> writes synthetic tones, records nothing
//
// Every message on stdout is one JSON object per line.

import AVFoundation
import AppKit
import CoreGraphics
import CoreMedia
import Foundation
import ScreenCaptureKit

let outputSampleRate = 16_000.0

// MARK: - JSON output

let stdoutLock = NSLock()

func emit(_ object: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: object) else { return }
  stdoutLock.lock()
  defer { stdoutLock.unlock() }
  var line = data
  line.append(0x0A)
  try? FileHandle.standardOutput.write(contentsOf: line)
}

func fail(_ code: String, _ message: String) -> Never {
  emit(["event": "error", "code": code, "message": message])
  exit(1)
}

// MARK: - WAV writer

/// Keeps the header sizes current while recording, so a killed process still leaves a playable file.
final class WavWriter {
  private let handle: FileHandle
  private(set) var frames = 0
  private var framesAtLastHeader = 0

  init(path: String) throws {
    guard FileManager.default.createFile(atPath: path, contents: nil, attributes: [.posixPermissions: 0o600]),
          let handle = FileHandle(forWritingAtPath: path)
    else { throw NSError(domain: "audio-capture", code: 1, userInfo: [NSLocalizedDescriptionKey: "Cannot create \(path)"]) }
    self.handle = handle
    try handle.write(contentsOf: header(dataBytes: 0))
  }

  private func header(dataBytes: Int) -> Data {
    var data = Data()
    func string(_ value: String) { data.append(value.data(using: .ascii)!) }
    func u32(_ value: UInt32) { withUnsafeBytes(of: value.littleEndian) { data.append(contentsOf: $0) } }
    func u16(_ value: UInt16) { withUnsafeBytes(of: value.littleEndian) { data.append(contentsOf: $0) } }
    let rate = UInt32(outputSampleRate)
    string("RIFF")
    u32(UInt32(truncatingIfNeeded: 36 + dataBytes))
    string("WAVE")
    string("fmt ")
    u32(16)
    u16(1) // PCM
    u16(2) // stereo
    u32(rate)
    u32(rate * 4)
    u16(4)
    u16(16)
    string("data")
    u32(UInt32(truncatingIfNeeded: dataBytes))
    return data
  }

  func write(left: [Float], right: [Float]) throws {
    let count = min(left.count, right.count)
    if count == 0 { return }
    var samples = [Int16](repeating: 0, count: count * 2)
    for i in 0..<count {
      samples[i * 2] = Int16(max(-1, min(1, left[i])) * 32767)
      samples[i * 2 + 1] = Int16(max(-1, min(1, right[i])) * 32767)
    }
    try samples.withUnsafeBytes { try handle.write(contentsOf: Data($0)) }
    frames += count
    if frames - framesAtLastHeader >= Int(outputSampleRate) * 2 { try updateHeader() }
  }

  private func updateHeader() throws {
    try handle.seek(toOffset: 0)
    try handle.write(contentsOf: header(dataBytes: frames * 4))
    try handle.seekToEnd()
    framesAtLastHeader = frames
  }

  func close() throws {
    try updateHeader()
    try handle.close()
  }
}

// MARK: - Signal check

/// Remembers when a source last delivered anything but digital silence.
struct SignalMonitor {
  private(set) var lastSignal = 0.0
  private(set) var heard = false

  mutating func observe(_ samples: [Float], at seconds: Double) {
    if samples.contains(where: { abs($0) > 1e-5 }) {
      lastSignal = seconds
      heard = true
    }
  }

  /// A working microphone always picks up some noise, so five silent seconds mean something is wrong.
  func microphoneSilent(at seconds: Double) -> Bool { seconds - lastSignal >= 5 }

  /// System audio is legitimately silent between speakers: only report it when nothing ever arrived.
  func systemSilent(at seconds: Double) -> Bool { !heard && seconds >= 60 }
}

// MARK: - Channel buffer and mixer

/// Samples of one source waiting to be interleaved. All access happens on the mixer queue.
struct Channel {
  var pending: [Float] = []
  var started = false
  var peakSquare: Float = 0
  var levelCount = 0

  mutating func append(_ samples: [Float], framesDueAtArrival: Int, written: Int) {
    if !started {
      // Align a late starting source with the recording timeline.
      started = true
      let lead = framesDueAtArrival - written - samples.count - pending.count
      if lead > 0 { pending.append(contentsOf: repeatElement(0, count: lead)) }
    }
    pending.append(contentsOf: samples)
    for value in samples { peakSquare += value * value }
    levelCount += samples.count
  }

  /// Returns exactly `count` samples, padding with silence when the source is behind.
  mutating func take(_ count: Int) -> [Float] {
    if pending.count >= count {
      let out = Array(pending[0..<count])
      pending.removeFirst(count)
      return out
    }
    let out = pending + [Float](repeating: 0, count: count - pending.count)
    pending.removeAll(keepingCapacity: true)
    return out
  }

  /// RMS since the previous call, mapped from -60...0 dBFS to 0...1.
  mutating func level() -> Double {
    defer { peakSquare = 0; levelCount = 0 }
    if levelCount == 0 { return 0 }
    let rms = (peakSquare / Float(levelCount)).squareRoot()
    let db = 20 * log10(Double(max(rms, 1e-7)))
    return max(0, min(1, (db + 60) / 60))
  }
}

final class Mixer {
  let queue = DispatchQueue(label: "mixer")
  private let writer: WavWriter
  private var mic = Channel()
  private var system = Channel()
  private var micSignal = SignalMonitor()
  private var systemSignal = SignalMonitor()
  /// Called on the mixer queue when the microphone warning starts or ends.
  var onSilence: ((Bool) -> Void)?
  private var warned = false
  private var timer: DispatchSourceTimer?
  private var startedAt = DispatchTime.now()
  private var ticks = 0
  private var paused = false
  private var pausedAt: UInt64 = 0
  private var pausedTotal: UInt64 = 0
  /// Audio is written this far behind real time so both sources have delivered it.
  private let latency = 0.6

  init(writer: WavWriter) { self.writer = writer }

  private var framesDue: Int {
    let now = paused ? pausedAt : DispatchTime.now().uptimeNanoseconds
    return Int(Double(now - startedAt.uptimeNanoseconds - pausedTotal) / 1e9 * outputSampleRate)
  }

  /// Seconds of audio recorded so far, pauses excluded.
  var seconds: Double { queue.sync { Double(framesDue) / outputSampleRate } }

  /// Returns false when already in the requested state. Audio heard while paused is discarded.
  func setPaused(_ value: Bool) -> Bool {
    queue.sync {
      if value == paused { return false }
      let now = DispatchTime.now().uptimeNanoseconds
      if value {
        flush(upTo: framesDue)
        paused = true
        pausedAt = now
      } else {
        pausedTotal += now - pausedAt
        paused = false
      }
      mic.pending.removeAll()
      system.pending.removeAll()
      return true
    }
  }

  func start() {
    queue.sync { startedAt = DispatchTime.now() }
    let timer = DispatchSource.makeTimerSource(queue: queue)
    timer.schedule(deadline: .now() + 0.1, repeating: 0.1)
    timer.setEventHandler { [weak self] in self?.tick() }
    timer.resume()
    self.timer = timer
  }

  func appendMic(_ samples: [Float]) {
    queue.async {
      if self.paused { return }
      self.micSignal.observe(samples, at: Double(self.framesDue) / outputSampleRate)
      self.mic.append(samples, framesDueAtArrival: self.framesDue, written: self.writer.frames)
    }
  }

  func appendSystem(_ samples: [Float]) {
    queue.async {
      if self.paused { return }
      self.systemSignal.observe(samples, at: Double(self.framesDue) / outputSampleRate)
      self.system.append(samples, framesDueAtArrival: self.framesDue, written: self.writer.frames)
    }
  }

  private func tick() {
    if !paused { flush(upTo: framesDue - Int(latency * outputSampleRate)) }
    // A source whose clock runs fast must not accumulate unbounded delay.
    let limit = Int(outputSampleRate * 2)
    if mic.pending.count > limit { mic.pending.removeFirst(mic.pending.count - limit) }
    if system.pending.count > limit { system.pending.removeFirst(system.pending.count - limit) }
    ticks += 1
    if ticks % 2 == 0 {
      let now = Double(framesDue) / outputSampleRate
      let micSilent = !paused && micSignal.microphoneSilent(at: now)
      let systemSilent = !paused && systemSignal.systemSilent(at: now)
      emit(["event": "level", "mic": mic.level(), "system": system.level(), "seconds": now,
            "micSilent": micSilent, "systemSilent": systemSilent])
      if (micSilent || systemSilent) != warned {
        warned = micSilent || systemSilent
        onSilence?(warned)
      }
    }
  }

  private func flush(upTo target: Int) {
    let count = target - writer.frames
    if count <= 0 { return }
    do {
      try writer.write(left: mic.take(count), right: system.take(count))
    } catch {
      emit(["event": "error", "code": "write_failed", "message": error.localizedDescription])
      exit(1)
    }
  }

  /// Writes everything recorded up to now and finalizes the header.
  func finish() -> Double {
    timer?.cancel()
    return queue.sync {
      flush(upTo: framesDue)
      try? writer.close()
      return Double(writer.frames) / outputSampleRate
    }
  }
}

// MARK: - Resampling

/// Converts any PCM buffer to 16 kHz mono Float32.
final class Resampler {
  private var converter: AVAudioConverter?
  private var inputFormat: AVAudioFormat?
  private let outputFormat = AVAudioFormat(
    commonFormat: .pcmFormatFloat32, sampleRate: outputSampleRate, channels: 1, interleaved: false)!

  func convert(_ buffer: AVAudioPCMBuffer) -> [Float] {
    if inputFormat != buffer.format {
      inputFormat = buffer.format
      converter = AVAudioConverter(from: buffer.format, to: outputFormat)
      converter?.downmix = true
    }
    guard let converter else { return [] }
    let capacity = AVAudioFrameCount(Double(buffer.frameLength) * outputSampleRate / buffer.format.sampleRate) + 64
    guard let out = AVAudioPCMBuffer(pcmFormat: outputFormat, frameCapacity: capacity) else { return [] }
    var supplied = false
    var error: NSError?
    converter.convert(to: out, error: &error) { _, status in
      if supplied {
        status.pointee = .noDataNow
        return nil
      }
      supplied = true
      status.pointee = .haveData
      return buffer
    }
    guard error == nil, let data = out.floatChannelData else { return [] }
    return Array(UnsafeBufferPointer(start: data[0], count: Int(out.frameLength)))
  }
}

// MARK: - Microphone

final class Microphone {
  private let engine = AVAudioEngine()
  private let resampler = Resampler()
  private let mixer: Mixer
  private var observer: NSObjectProtocol?

  init(mixer: Mixer) { self.mixer = mixer }

  func start() throws {
    try install()
    // Restart the tap when the input device changes (headset plugged in or removed).
    observer = NotificationCenter.default.addObserver(
      forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main
    ) { [weak self] _ in
      guard let self else { return }
      self.engine.inputNode.removeTap(onBus: 0)
      self.engine.stop()
      do { try self.install() } catch {
        emit(["event": "warning", "code": "mic_restart_failed", "message": error.localizedDescription])
      }
    }
  }

  private func install() throws {
    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    guard format.sampleRate > 0, format.channelCount > 0 else {
      throw NSError(domain: "audio-capture", code: 2, userInfo: [NSLocalizedDescriptionKey: "No input device"])
    }
    input.installTap(onBus: 0, bufferSize: 4096, format: format) { [weak self] buffer, _ in
      guard let self else { return }
      self.mixer.appendMic(self.resampler.convert(buffer))
    }
    engine.prepare()
    try engine.start()
  }

  func stop() {
    if let observer { NotificationCenter.default.removeObserver(observer) }
    engine.inputNode.removeTap(onBus: 0)
    engine.stop()
  }
}

// MARK: - System audio

final class SystemAudio: NSObject, SCStreamOutput, SCStreamDelegate {
  private var stream: SCStream?
  private let resampler = Resampler()
  private let mixer: Mixer
  private let queue = DispatchQueue(label: "system-audio")

  init(mixer: Mixer) { self.mixer = mixer }

  func start() async throws {
    let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
    guard let display = content.displays.first else {
      throw NSError(domain: "audio-capture", code: 3, userInfo: [NSLocalizedDescriptionKey: "No display available"])
    }
    let filter = SCContentFilter(display: display, excludingApplications: [], exceptingWindows: [])
    let config = SCStreamConfiguration()
    config.capturesAudio = true
    config.excludesCurrentProcessAudio = true
    config.sampleRate = 48_000
    config.channelCount = 1
    // ScreenCaptureKit always produces video; keep it as small and rare as possible and discard it.
    config.width = 2
    config.height = 2
    config.minimumFrameInterval = CMTime(value: 1, timescale: 1)
    config.showsCursor = false
    let stream = SCStream(filter: filter, configuration: config, delegate: self)
    try stream.addStreamOutput(self, type: .audio, sampleHandlerQueue: queue)
    try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
    try await stream.startCapture()
    self.stream = stream
  }

  func stop() async {
    try? await stream?.stopCapture()
    stream = nil
  }

  func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
    guard type == .audio, sampleBuffer.isValid else { return }
    try? sampleBuffer.withAudioBufferList { list, _ in
      guard var description = sampleBuffer.formatDescription?.audioStreamBasicDescription,
            let format = AVAudioFormat(streamDescription: &description),
            let buffer = AVAudioPCMBuffer(pcmFormat: format, bufferListNoCopy: list.unsafePointer)
      else { return }
      mixer.appendSystem(resampler.convert(buffer))
    }
  }

  func stream(_ stream: SCStream, didStopWithError error: Error) {
    emit(["event": "warning", "code": "system_audio_stopped", "message": error.localizedDescription])
  }
}

// MARK: - Permissions

func microphoneStatus() -> String {
  switch AVCaptureDevice.authorizationStatus(for: .audio) {
  case .authorized: return "granted"
  case .denied, .restricted: return "denied"
  default: return "undetermined"
  }
}

func permissionReport() -> [String: Any] {
  ["event": "permissions", "microphone": microphoneStatus(),
   "screenRecording": CGPreflightScreenCaptureAccess() ? "granted" : "denied"]
}

// MARK: - Menu bar indicator

/// Elapsed time with pause/resume and stop buttons in the macOS menu bar, in one quiet colour.
@MainActor
final class RecordingIndicator: NSObject {
  private let item: NSStatusItem = {
    // New items appear leftmost, where a crowded menu bar hides them behind the notch. Ask for a
    // place near the clock instead (points from the right edge); the user can still Cmd-drag it.
    let name = "MeetingRecorderIndicator"
    let key = "NSStatusItem Preferred Position \(name)"
    if UserDefaults.standard.object(forKey: key) == nil { UserDefaults.standard.set(200, forKey: key) }
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    item.autosaveName = name
    return item
  }()
  private let english: Bool
  private let elapsed: () -> Double
  private let onPause: (Bool) -> Void
  private let onStop: () -> Void
  private let label = NSTextField(labelWithString: "")
  private let warning = NSImageView()
  private(set) var pauseButton = NSButton()
  private(set) var stopButton = NSButton()
  private var paused = false
  private var timer: Timer?

  init(english: Bool, elapsed: @escaping () -> Double, onPause: @escaping (Bool) -> Void, onStop: @escaping () -> Void) {
    self.english = english
    self.elapsed = elapsed
    self.onPause = onPause
    self.onStop = onStop
    super.init()
    label.font = NSFont.monospacedDigitSystemFont(ofSize: NSFont.smallSystemFontSize, weight: .regular)
    label.textColor = .secondaryLabelColor
    pauseButton = button("pause.fill", english ? "Pause" : "Pausa", #selector(togglePause))
    stopButton = button("stop.fill", english ? "Stop recording" : "Ferma registrazione", #selector(stopRecording))
    warning.image = symbol("mic.slash", english ? "No audio signal" : "Nessun segnale audio")
    warning.contentTintColor = .secondaryLabelColor
    warning.toolTip = english ? "No audio signal: check the microphone" : "Nessun segnale audio: controlla il microfono"
    warning.isHidden = true
    let stack = NSStackView(views: [warning, label, pauseButton, stopButton])
    stack.spacing = 7
    stack.translatesAutoresizingMaskIntoConstraints = false
    if let host = item.button {
      host.addSubview(stack)
      NSLayoutConstraint.activate([
        stack.centerXAnchor.constraint(equalTo: host.centerXAnchor),
        stack.centerYAnchor.constraint(equalTo: host.centerYAnchor),
      ])
    }
    refresh()
    // Room for the longest time, so the buttons do not move under the pointer.
    item.length = 100
    let timer = Timer(timeInterval: 0.5, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated { self?.refresh() }
    }
    RunLoop.main.add(timer, forMode: .common)
    self.timer = timer
  }

  private func symbol(_ name: String, _ description: String) -> NSImage {
    let image = NSImage(systemSymbolName: name, accessibilityDescription: description) ?? NSImage()
    return image.withSymbolConfiguration(.init(pointSize: 10, weight: .regular)) ?? image
  }

  private func button(_ name: String, _ description: String, _ action: Selector) -> NSButton {
    let button = NSButton(image: symbol(name, description), target: self, action: action)
    button.isBordered = false
    button.contentTintColor = .secondaryLabelColor
    button.toolTip = description
    button.widthAnchor.constraint(equalToConstant: 16).isActive = true
    return button
  }

  private func refresh() {
    let total = Int(elapsed())
    label.stringValue = total >= 3600
      ? String(format: "%d:%02d:%02d", total / 3600, total / 60 % 60, total % 60)
      : String(format: "%02d:%02d", total / 60, total % 60)
    label.textColor = paused ? .tertiaryLabelColor : .secondaryLabelColor
  }

  /// Shows the state decided by the recorder, whether it was changed here or from Paseo.
  func show(paused value: Bool) {
    paused = value
    let description = value ? (english ? "Resume" : "Riprendi") : (english ? "Pause" : "Pausa")
    pauseButton.image = symbol(value ? "play.fill" : "pause.fill", description)
    pauseButton.toolTip = description
    refresh()
  }

  func show(silent: Bool) {
    warning.isHidden = !silent
    item.length = silent ? 118 : 100
  }

  /// Where the item was placed, or nil when macOS did not put it on screen.
  var frame: NSRect? { item.button?.window?.frame }

  /// Whether a click in the middle of `button` would reach it.
  func receivesClicks(_ button: NSButton) -> Bool {
    guard let content = button.window?.contentView else { return false }
    content.layoutSubtreeIfNeeded()
    let middle = button.convert(NSPoint(x: button.bounds.midX, y: button.bounds.midY), to: nil)
    return content.hitTest(content.superview?.convert(middle, from: nil) ?? middle) === button
  }

  @objc private func togglePause() { onPause(!paused) }
  @objc private func stopRecording() { onStop() }

  func remove() {
    timer?.invalidate()
    NSStatusBar.system.removeStatusItem(item)
  }
}

// MARK: - Commands

func record(to path: String) async {
  if AVCaptureDevice.authorizationStatus(for: .audio) == .notDetermined {
    _ = await AVCaptureDevice.requestAccess(for: .audio)
  }
  if microphoneStatus() != "granted" {
    fail("microphone_denied", "Microphone permission is missing. Enable it for Paseo in System Settings > Privacy & Security > Microphone.")
  }
  if !CGPreflightScreenCaptureAccess() && !CGRequestScreenCaptureAccess() {
    fail("screen_denied", "Screen Recording permission is missing. Enable it for Paseo in System Settings > Privacy & Security > Screen & System Audio Recording, then restart Paseo.")
  }

  let writer: WavWriter
  do { writer = try WavWriter(path: path) } catch { fail("write_failed", error.localizedDescription) }
  let mixer = Mixer(writer: writer)
  let system = SystemAudio(mixer: mixer)
  let microphone = Microphone(mixer: mixer)

  // Sources of stop requests are armed before capture starts, so none is lost.
  let (stops, stopper) = AsyncStream<String>.makeStream()
  var signalSources: [DispatchSourceSignal] = []
  for number in [SIGINT, SIGTERM, SIGHUP] {
    signal(number, SIG_IGN)
    let source = DispatchSource.makeSignalSource(signal: number, queue: .global())
    source.setEventHandler { stopper.yield("signal") }
    source.resume()
    signalSources.append(source)
  }
  signal(SIGPIPE, SIG_IGN)
  // "pause" and "resume" travel on the same stream as stop requests, so they are applied in order.
  Thread.detachNewThread {
    while let line = readLine() {
      let command = line.trimmingCharacters(in: .whitespaces)
      if command == "stop" { break }
      if command == "pause" || command == "resume" { stopper.yield(command) }
    }
    stopper.yield("stdin") // "stop" or the parent closed the pipe
  }

  mixer.start()
  do {
    try await system.start()
    try microphone.start()
  } catch {
    _ = mixer.finish()
    try? FileManager.default.removeItem(atPath: path)
    fail("capture_failed", error.localizedDescription)
  }
  emit(["event": "ready", "path": path, "sampleRate": Int(outputSampleRate), "channels": 2])
  let english = arguments.firstIndex(of: "--language").map { $0 + 1 < arguments.count && arguments[$0 + 1] == "en" } ?? false
  let indicator = await RecordingIndicator(
    english: english,
    elapsed: { mixer.seconds },
    onPause: { stopper.yield($0 ? "pause" : "resume") },
    onStop: { stopper.yield("menu") })
  mixer.onSilence = { silent in
    Task { @MainActor in indicator.show(silent: silent) }
  }

  for await command in stops {
    guard command == "pause" || command == "resume" else { break }
    let paused = command == "pause"
    if mixer.setPaused(paused) {
      emit(["event": paused ? "paused" : "resumed", "seconds": mixer.seconds])
      await indicator.show(paused: paused)
    }
  }
  await indicator.remove()
  microphone.stop()
  await system.stop()
  let seconds = mixer.finish()
  signalSources.forEach { $0.cancel() }
  emit(["event": "stopped", "path": path, "seconds": seconds])
  exit(0)
}

func selftest(to path: String) {
  do {
    let writer = try WavWriter(path: path)
    let count = Int(outputSampleRate)
    let tone = { (hz: Double) in (0..<count).map { Float(0.5 * sin(2 * .pi * hz * Double($0) / outputSampleRate)) } }
    try writer.write(left: tone(440), right: tone(880))
    try writer.close()
    emit(["event": "stopped", "path": path, "seconds": 1])
    exit(0)
  } catch {
    fail("write_failed", error.localizedDescription)
  }
}

let arguments = Array(CommandLine.arguments.dropFirst())

func outputArgument() -> String {
  guard let index = arguments.firstIndex(of: "--output"), index + 1 < arguments.count else {
    fail("usage", "Missing --output <file.wav>")
  }
  return arguments[index + 1]
}

switch arguments.first {
case "record":
  let path = outputArgument()
  Task { await record(to: path) }
  // The app run loop serves the menu bar item and delivers audio engine notifications.
  NSApplication.shared.setActivationPolicy(.accessory)
  NSApplication.shared.run()
case "check":
  emit(permissionReport())
case "request":
  Task {
    _ = await AVCaptureDevice.requestAccess(for: .audio)
    _ = CGRequestScreenCaptureAccess()
    emit(permissionReport())
    exit(0)
  }
  RunLoop.main.run()
case "indicator-test":
  // Shows the menu bar item for a few seconds and exercises its buttons. Records nothing.
  NSApplication.shared.setActivationPolicy(.accessory)
  Task { @MainActor in
    var pressed: [String] = []
    let indicator = RecordingIndicator(
      english: true, elapsed: { 754 },
      onPause: { pressed.append($0 ? "pause" : "resume") },
      onStop: { pressed.append("stop") })
    try? await Task.sleep(nanoseconds: 1_500_000_000)
    let clickable = indicator.receivesClicks(indicator.pauseButton) && indicator.receivesClicks(indicator.stopButton)
    indicator.pauseButton.performClick(nil)
    indicator.show(paused: true)
    indicator.pauseButton.performClick(nil)
    indicator.stopButton.performClick(nil)
    indicator.show(silent: true)
    try? await Task.sleep(nanoseconds: 1_500_000_000)
    let frame = indicator.frame
    emit(["event": "indicator", "visible": frame != nil, "width": frame?.width ?? 0, "x": frame?.minX ?? 0,
          "clickable": clickable, "pressed": pressed])
    indicator.remove()
    exit(0)
  }
  NSApplication.shared.run()
case "silence-test":
  // Exercises the signal check with synthetic samples. Records nothing.
  var mic = SignalMonitor()
  var system = SignalMonitor()
  let noise: [Float] = [0.001, -0.001]
  let zero: [Float] = [0, 0]
  mic.observe(noise, at: 1)
  mic.observe(zero, at: 7)
  system.observe(zero, at: 30)
  var heard = system
  heard.observe(noise, at: 40)
  emit(["event": "silence", "micAt5": mic.microphoneSilent(at: 5), "micAt7": mic.microphoneSilent(at: 7),
        "systemAt30": system.systemSilent(at: 30), "systemAt61": system.systemSilent(at: 61),
        "heardSystemAt600": heard.systemSilent(at: 600)])
case "selftest":
  selftest(to: outputArgument())
default:
  fail("usage", "Usage: audio-capture record|selftest --output <file.wav> | check | request")
}
