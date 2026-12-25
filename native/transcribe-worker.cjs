// Runs in its own process: sherpa-onnx decoding is synchronous and memory hungry.
// Usage: <node|electron-as-node> transcribe-worker.cjs <job.json>
// stdout carries one JSON object per line.
"use strict";
const fs = require("node:fs");

const RATE = 16000;
const VAD_WINDOW = 512;
const GAP = RATE / 4;
const PADDING = Math.round(RATE * 0.35);
const MIN_TURN_SECONDS = 0.6;

const job = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const sherpa = require(job.sherpaPath);
const emit = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const warnings = [];

function recognizerConfig() {
  const { family, files } = job.engine;
  const model = { tokens: files.tokens, numThreads: job.threads, provider: "cpu", debug: 0 };
  const language = job.language === "auto" ? "" : job.language;
  if (family === "transducer") {
    model.transducer = { encoder: files.encoder, decoder: files.decoder, joiner: files.joiner };
    model.modelType = "nemo_transducer";
  } else if (family === "whisper") {
    model.whisper = { encoder: files.encoder, decoder: files.decoder, language, task: "transcribe" };
  } else if (family === "sense_voice") {
    model.senseVoice = { model: files.model, language: "", useInverseTextNormalization: 1 };
  } else if (family === "dolphin") {
    model.dolphin = { model: files.model };
  } else if (family === "nemo_ctc") {
    model.nemoCtc = { model: files.model };
  } else {
    throw new Error(`Unsupported model family: ${family}`);
  }
  return { featConfig: { sampleRate: RATE, featureDim: 80 }, modelConfig: model, decodingMethod: "greedy_search" };
}

const recognizer = new sherpa.OfflineRecognizer(recognizerConfig());

function transcribe(samples) {
  // The VAD cuts tightly; without silence around it the recognizer loses first words.
  const padded = new Float32Array(samples.length + PADDING * 2);
  padded.set(samples, PADDING);
  const stream = recognizer.createStream();
  stream.acceptWaveform({ samples: padded, sampleRate: RATE });
  recognizer.decode(stream);
  return (recognizer.getResult(stream).text || "").trim();
}

function createVad() {
  return new sherpa.Vad(
    {
      sileroVad: {
        model: job.vadModel,
        threshold: 0.5,
        minSpeechDuration: 0.25,
        minSilenceDuration: 0.5,
        maxSpeechDuration: 20,
        windowSize: VAD_WINDOW,
      },
      sampleRate: RATE,
      numThreads: 1,
      debug: 0,
    },
    60,
  );
}

/** Feeds arbitrary blocks to the VAD and hands each speech segment to `onSegment`. */
function vadFeeder(onSegment) {
  const vad = createVad();
  let rest = new Float32Array(0);
  const drain = () => {
    while (!vad.isEmpty()) {
      // `false`: copy the samples, Electron forbids external buffers.
      const segment = vad.front(false);
      vad.pop();
      onSegment(segment.start, Float32Array.from(segment.samples));
    }
  };
  return {
    push(block) {
      const all = new Float32Array(rest.length + block.length);
      all.set(rest);
      all.set(block, rest.length);
      let offset = 0;
      for (; offset + VAD_WINDOW <= all.length; offset += VAD_WINDOW) {
        vad.acceptWaveform(all.slice(offset, offset + VAD_WINDOW));
        drain();
      }
      rest = all.slice(offset);
    },
    end() {
      if (rest.length) {
        const last = new Float32Array(VAD_WINDOW);
        last.set(rest);
        vad.acceptWaveform(last);
      }
      vad.flush();
      drain();
    },
  };
}

function findData(fd) {
  const head = Buffer.alloc(12);
  fs.readSync(fd, head, 0, 12, 0);
  if (head.toString("ascii", 0, 4) !== "RIFF" || head.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("Not a WAV file");
  }
  const size = fs.fstatSync(fd).size;
  const chunk = Buffer.alloc(24);
  for (let position = 12; position + 8 <= size; ) {
    fs.readSync(fd, chunk, 0, 24, position);
    const id = chunk.toString("ascii", 0, 4);
    const length = chunk.readUInt32LE(4);
    if (id === "fmt ") {
      const format = [chunk.readUInt16LE(8), chunk.readUInt16LE(10), chunk.readUInt32LE(12), chunk.readUInt16LE(22)];
      if (format.join() !== `1,2,${RATE},16`) throw new Error("Expected 16 kHz 16-bit stereo PCM");
    }
    if (id === "data") {
      // A recording that was killed may carry a stale length: trust the file size.
      return { offset: position + 8, bytes: size - position - 8 };
    }
    position += 8 + length + (length % 2);
  }
  throw new Error("WAV file has no data chunk");
}

function overlap(a, b) {
  return Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
}

/** Splits each remote speech segment where the diarization says the speaker changes. */
function diarize(speech) {
  const whole = () => speech.map((s) => ({ ...s, speaker: 0 }));
  if (!job.diarization || speech.length === 0) return whole();
  const total = speech.reduce((sum, s) => sum + s.samples.length + GAP, 0);
  const compact = new Float32Array(total);
  const offsets = [];
  let cursor = 0;
  for (const segment of speech) {
    offsets.push(cursor / RATE);
    compact.set(segment.samples, cursor);
    cursor += segment.samples.length + GAP;
  }
  let turns;
  try {
    const diarization = new sherpa.OfflineSpeakerDiarization({
      segmentation: { pyannote: { model: job.diarization.segmentation }, numThreads: job.threads },
      embedding: { model: job.diarization.embedding, numThreads: job.threads },
      clustering: { numClusters: -1, threshold: job.diarization.threshold },
      minDurationOn: 0.3,
      minDurationOff: 0.5,
    });
    turns = diarization.process(compact);
  } catch (error) {
    warnings.push(`Speaker recognition failed: ${error.message}`);
    return whole();
  }
  const pieces = [];
  speech.forEach((segment, index) => {
    const range = { start: offsets[index], end: offsets[index] + segment.samples.length / RATE };
    let parts = turns
      .filter((turn) => overlap(turn, range) > 0)
      .map((turn) => ({ start: Math.max(turn.start, range.start), end: Math.min(turn.end, range.end), speaker: turn.speaker }))
      .sort((a, b) => a.start - b.start);
    // Very short turns are usually noise or overlap: drop them before cutting.
    const long = parts.filter((part) => part.end - part.start >= MIN_TURN_SECONDS);
    if (long.length) parts = long;
    else if (parts.length) parts = [parts.reduce((a, b) => (overlap(b, range) > overlap(a, range) ? b : a))];
    if (parts.length === 0) {
      const middle = (range.start + range.end) / 2;
      const distance = (t) => Math.abs((t.start + t.end) / 2 - middle);
      const nearest = turns.length ? turns.reduce((a, b) => (distance(b) < distance(a) ? b : a)) : null;
      pieces.push({ ...segment, speaker: nearest ? nearest.speaker : 0 });
      return;
    }
    const merged = [];
    for (const part of parts) {
      const last = merged[merged.length - 1];
      if (last && last.speaker === part.speaker) last.end = Math.max(last.end, part.end);
      else merged.push({ ...part });
    }
    merged.forEach((part, i) => {
      const from = i === 0 ? range.start : (merged[i - 1].end + part.start) / 2;
      const to = i === merged.length - 1 ? range.end : (part.end + merged[i + 1].start) / 2;
      const a = Math.round((from - range.start) * RATE);
      const b = Math.round((to - range.start) * RATE);
      if (b - a < RATE * 0.2) return;
      pieces.push({ start: segment.start + a / RATE, samples: segment.samples.subarray(a, b), speaker: part.speaker });
    });
  });
  return pieces;
}

function main() {
  const segments = [];
  const add = (channel, speaker, start, samples) => {
    const text = transcribe(samples);
    if (text) segments.push({ start, end: start + samples.length / RATE, speaker, channel, text });
  };

  const speech = [];
  const mic = vadFeeder((start, samples) => add("mic", "Tu", start / RATE, samples));
  const system = vadFeeder((start, samples) => speech.push({ start: start / RATE, samples }));

  const fd = fs.openSync(job.wav, "r");
  const data = findData(fd);
  const frames = Math.floor(data.bytes / 4);
  const block = Buffer.alloc(RATE * 4 * 5);
  let done = 0;
  while (done < frames) {
    const read = fs.readSync(fd, block, 0, Math.min(block.length, (frames - done) * 4), data.offset + done * 4);
    const count = Math.floor(read / 4);
    if (count === 0) break;
    const left = new Float32Array(count);
    const right = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      left[i] = block.readInt16LE(i * 4) / 32768;
      right[i] = block.readInt16LE(i * 4 + 2) / 32768;
    }
    mic.push(left);
    system.push(right);
    done += count;
    emit({ type: "progress", progress: (done / frames) * 0.5, detail: "Trascrizione del microfono" });
  }
  fs.closeSync(fd);
  mic.end();
  system.end();

  emit({ type: "progress", progress: 0.55, detail: "Riconoscimento dei parlanti" });
  const pieces = diarize(speech);
  const labels = new Map();
  pieces.sort((a, b) => a.start - b.start);
  pieces.forEach((piece, index) => {
    if (!labels.has(piece.speaker)) labels.set(piece.speaker, `Partecipante ${labels.size + 1}`);
    add("system", job.diarization ? labels.get(piece.speaker) : "Partecipante 1", piece.start, piece.samples);
    emit({ type: "progress", progress: 0.6 + (0.4 * (index + 1)) / pieces.length, detail: "Trascrizione dei partecipanti" });
  });

  segments.sort((a, b) => a.start - b.start);
  emit({ type: "result", segments, warnings, durationSeconds: frames / RATE });
}

try {
  main();
} catch (error) {
  emit({ type: "error", message: error.message || String(error) });
  process.exitCode = 1;
}
