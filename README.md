# paseo-plugin-meeting-recorder

Registrazione riunioni senza bot per [Paseo](https://paseo.sh), su macOS 13+ con Apple Silicon: trascrizione locale, parlanti distinti, riassunto strutturato, esportazione automatica e memoria interrogabile dagli agenti.

## Come funziona

1. `audio-capture` (Swift) registra il **microfono sul canale sinistro** e l'**audio di sistema sul canale destro** in WAV PCM 16 bit, 16 kHz.
2. Un processo separato trascrive con `sherpa-onnx` (quello incluso in Paseo) e con i modelli in `$PASEO_HOME/models/local-speech`, senza duplicarne i pesi.
3. Il microfono è etichettato `Tu`; l'audio remoto viene diviso in `Partecipante 1`, `Partecipante 2`, …
4. Viene generato il riassunto: titolo e metadati, Executive Summary, Punti Chiave, Decisioni, Action Items.
5. Il file master `$PASEO_HOME/meetings/<timestamp>-<slug>.md` contiene sempre il riassunto in cima e la trascrizione completa in fondo.

La registrazione avviene **sul Mac dove gira il daemon di Paseo**, anche se usi l'app da un altro dispositivo.

Mentre registri, nella barra dei menu di macOS compaiono il tempo trascorso e i pulsanti pausa/riprendi e stop; gli stessi comandi sono nel pannello. In pausa non viene salvato nulla. Se il microfono non manda alcun segnale per 5 secondi, o l'audio di sistema non è ancora arrivato dopo un minuto, compaiono un piccolo microfono barrato in alto e una riga nel pannello. Se la barra è molto piena, macOS può nascondere l'indicatore.

## Requisiti

- macOS 13 o successivo, Apple Silicon.
- Paseo 0.22.4 o successivo, con i plugin abilitati (Settings > Plugins).
- Almeno un modello vocale locale scaricato in Paseo (es. `parakeet-tdt-0.6b-v3-int8`).
- Xcode Command Line Tools (`xcode-select --install`) per installare da sorgente.

## Installazione

I plugin di Paseo sono codice fidato senza sandbox: leggi il sorgente prima di installare.

### Da Git

```bash
paseo plugin install github:Thomas13t/paseo-plugin-meeting-recorder --ref v1.4.0
```

Paseo esegue `scripts/build-native.sh` e compila il binario.

### Da GitHub Release

`paseo plugin install` non accetta direttamente un `.tgz`: estrailo in una cartella stabile (il plugin gira da lì) e installa la cartella.

```bash
mkdir -p ~/paseo-plugins/meeting-recorder
tar -xzf paseo-plugin-meeting-recorder-1.4.0.tgz -C ~/paseo-plugins/meeting-recorder
paseo plugin install ~/paseo-plugins/meeting-recorder/package
```

L'archivio contiene già `bin/audio-capture`. Se il binario manca, il plugin lo compila al primo avvio con `swiftc`.

Compare la voce **Meeting Recorder** nella barra laterale. In un workspace puoi anche aprirlo come pannello dal Command Center (Cmd+K, **Apri Meeting Recorder**).

## Permessi macOS

In **Impostazioni di Sistema > Privacy e sicurezza** abilita Paseo (o il terminale da cui avvii il daemon) in:

| Permesso | Serve per |
| --- | --- |
| Microfono | il tuo canale |
| Registrazione schermo e audio di sistema | l'audio dei partecipanti (il video viene scartato) |
| Automazione > Note | solo per l'esportazione in Apple Note |

Dopo aver concesso la registrazione schermo, riavvia Paseo. Il pulsante **Verifica permessi macOS** nella scheda Registra mostra lo stato.

## Impostazioni

### Trascrizione

- **Modello**: i modelli trovati in `local-speech`, oppure il default di dettatura di Paseo.
- **Riconoscimento parlanti**: solo dopo aver attivato **Autorizza il download dei modelli**, scarica da GitHub (k2-fsa/sherpa-onnx) i modelli di segmentazione ed embedding, circa 45 MB, verificati con SHA-256, in `$PASEO_HOME/plugin-data/meeting-recorder/models`.
- **Lingua**: ha effetto su Whisper; Parakeet la rileva da solo.
- **Conserva l'audio**: disattivo di default. Il WAV resta comunque se la trascrizione fallisce o non rileva parlato. Un'ora occupa circa 230 MB.

### Riassunto

| Provider | Configurazione | Dove va la trascrizione |
| --- | --- | --- |
| Paseo Default Agent | `provider/modello`, vuoto = automatico | al provider dell'agente (cloud per Claude, Codex, …) |
| Ollama | endpoint e modello (`llama3.2`) | resta sul Mac |
| OpenAI / compatibile | endpoint, modello, API Key | all'endpoint configurato |

L'API Key e il token Notion sono salvati nel Portachiavi di macOS.

L'agente Paseo parte in background con una policy che nega le richieste di permesso, perché la trascrizione è testo scritto da altri. Per riunioni riservate o con partecipanti non fidati usa Ollama, che non ha strumenti.

## Esportazioni

Di default esce solo il riassunto. Con **Includi trascrizione completa** si aggiunge in fondo, oppure come documento separato. Le destinazioni attive vengono alimentate dopo ogni riassunto; rigenerandolo, Note, Notion e webhook già riusciti non vengono ripetuti (usa **Esporta ora**).

- **Cartella / Obsidian**: indica il percorso (es. `~/Documents/Vault/Meetings`). Il file ha frontmatter YAML con data, durata, partecipanti e tag `meeting`.
- **Apple Note**: indica la cartella; viene creata se manca.
- **Notion**: crea un'integrazione su <https://www.notion.so/my-integrations>, condividi il database con l'integrazione, poi inserisci token e Database ID. Il titolo è sempre mappato; data e partecipanti se il database ha una proprietà Date e una Multi-select (o testo) chiamata `Partecipanti`/`Participants`.
- **Webhook**: POST JSON `{ title, summary, actionItems, transcript?, metadata }`. Per Slack usa un flusso intermedio (n8n, Make, Workflow Builder) che legga questi campi.

**Testa esportazione** salva le impostazioni e prova la destinazione: la cartella viene verificata in scrittura, Notion in lettura, Note e webhook ricevono un contenuto di prova.

## Lavorare su una riunione

Apri una riunione e premi **Lavora con un agente**, poi scegli dove: cerca un workspace per nome, creane uno nuovo scrivendone il nome (la cartella nasce in `$PASEO_HOME/meetings/workspaces`), oppure usa la cartella delle riunioni. Parte una conversazione che ha già il riassunto e può leggere la trascrizione. Con Claude parte in modalità "Always Ask". Il contenuto della riunione viene inviato al provider dell'agente, anche se per i riassunti usi Ollama.

## Archiviare ed eliminare

Ogni riunione ha **Archive** e **Delete** nell'elenco e nella scheda aperta. Le archiviate stanno in **Archived** e restano cercabili dagli agenti. Delete chiede conferma e rimuove trascrizione, riassunto e audio; le copie già esportate restano dove sono.

## Tool per gli agenti

- `search_meetings(query, limit)`
- `get_meeting_transcript(meetingId, offset)`

Sono disponibili agli agenti (non in background) il cui provider supporta i tool dei plugin. **Di default un agente di qualsiasi workspace può leggere le trascrizioni complete di tutte le riunioni.** In **Impostazioni > Accesso degli agenti** puoi limitarlo al proprio workspace o disattivarlo:

- la riunione registrata da un pannello in un workspace appartiene a quello; puoi cambiarlo nella scheda della riunione;
- l'agente aperto con **Lavora con un agente** legge sempre quella riunione;
- il limite vale per i tool del plugin: un agente con accesso ai file può comunque leggere `$PASEO_HOME/meetings`.

## Limiti

- Con gli altoparlanti il microfono sente anche i partecipanti: le copie evidenti vengono rimosse, ma le cuffie danno risultati migliori.
- Voci simili o sovrapposte possono essere attribuite male.
- I permessi sono attribuiti all'app che ha avviato il daemon.
- Interfaccia e documenti sono in inglese; l'italiano si sceglie in **Impostazioni > Plugin language**.

## Consenso

Registrare una conversazione richiede di norma di informare i partecipanti e, in molti casi, di ottenerne il consenso. La responsabilità è di chi registra.

## Sviluppo

```bash
npm install
npm run build           # incorpora i sorgenti, compila Swift, typecheck, bundle
npm test
npm run package:plugin  # crea il .tgz
paseo plugin install "$PWD"
paseo plugin reload meeting-recorder
```

Dopo aver modificato `native/`, esegui `npm run embed` e committa `server/embedded.generated.ts`.

Per pubblicare: aggiorna `version` e `CHANGELOG.md`, poi `git tag v1.4.0 && git push origin main v1.4.0`. Il workflow crea la GitHub Release.
