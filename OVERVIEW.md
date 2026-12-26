Meeting Recorder records your meetings on the Mac that runs the Paseo daemon, without a bot joining the call.

## How it works

Your microphone and the system audio are captured on separate channels. Transcription and speaker recognition run locally with the speech models Paseo already downloaded. A structured summary is then written by a Paseo agent, Ollama or an OpenAI compatible API, and exported where you choose. Agents can search past meetings.

While recording, the elapsed time shows in the macOS menu bar with pause and stop buttons, which are also in the panel.

## Setup

macOS 13 or later on Apple Silicon, Paseo 0.22.4 or later, one Paseo local speech model, and the Xcode Command Line Tools when building from source. macOS asks for Microphone and Screen & System Audio Recording permission.

## Data and limits

Audio and transcripts stay in the Paseo home folder. The transcript is sent to the summary engine you pick: the Paseo agent and OpenAI options send it to a cloud service, Ollama keeps it local. Exports send the content to the destinations you enable. By default, foreground agents with tool support in any workspace can retrieve full transcripts of every meeting. A setting limits this to meetings of the agent's own workspace, or turns it off; it restricts the plugin tools, not agents that can read files on the Mac. Telling remote speakers apart needs two models that Paseo does not include: a pyannote segmentation model and a NeMo TitaNet speaker model, about 45 MB from the k2-fsa/sherpa-onnx releases on GitHub, checked against pinned SHA-256 hashes. They are downloaded only after you allow it in the plugin settings. The interface and documents are in English by default; Italian can be selected in the settings.
