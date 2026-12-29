# Changelog

Il formato segue [Keep a Changelog](https://keepachangelog.com/it/1.1.0/) e il versionamento è [semver](https://semver.org/lang/it/).

## [1.5.0] - 2026-12-29

### Aggiunto

- Scelta del workspace con ricerca per nome e creazione di uno nuovo.

### Corretto

- Su Paseo 0.23 il riassunto con l'agente Paseo falliva.
- "Esporta ora" senza destinazioni attive ora spiega cosa fare accanto al pulsante.

## [1.4.0] - 2026-12-27

### Aggiunto

- Avviso discreto quando non arriva segnale dal microfono o dall'audio di sistema.

## [1.3.0] - 2026-12-26

### Aggiunto

- Accesso degli agenti alle riunioni: tutti i workspace, solo il proprio, o disattivato.
- Workspace di appartenenza di ogni riunione.

## [1.2.0] - 2026-12-25

### Aggiunto

- Archiviazione delle riunioni, ed eliminazione direttamente dall'elenco.

## [1.1.0] - 2026-12-25

### Aggiunto

- Lingua del plugin: inglese (predefinita) o italiano.
- Pausa/riprendi e stop, nel pannello e nella barra dei menu.

### Modificato

- Indicatore nella barra dei menu in un solo colore, senza rosso.

## [1.0.1] - 2026-12-25

### Modificato

- Indicatore nella barra dei menu più discreto.

## [1.0.0] - 2026-12-25

### Aggiunto

- Cattura nativa microfono + audio di sistema in WAV stereo 16 kHz (ScreenCaptureKit, AVAudioEngine).
- Trascrizione locale con i modelli di Paseo e riconoscimento dei parlanti.
- Riassunto strutturato con agente Paseo, Ollama o API compatibile OpenAI.
- Esportazione in cartella/Obsidian, Apple Note, Notion e webhook.
- Pulsante "Lavora con un agente" per aprire una conversazione su una riunione.
- Download dei modelli solo dopo consenso esplicito.
- Indicatore discreto di registrazione nella barra dei menu di macOS, con comando per fermare.
- Pannello workspace (Registra, Riunioni, Impostazioni) e tool agente `search_meetings`, `get_meeting_transcript`.
