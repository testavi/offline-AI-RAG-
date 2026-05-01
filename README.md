#RAG Assistant

A fully **local**, **air-gapped** Retrieval-Augmented Generation (RAG) system. Upload your documents, ask questions, and get intelligent answers — all running on your own server with **zero cloud dependencies**. No OpenAI, no Anthropic, no data leaving your network.

Built to run on an IPv6-only RHEL8 server with no direct internet, accessed through a multi-hop SSH tunnel from a Windows laptop.

---

## What It Does

- 📄 **Upload documents** — PDF, TXT, Markdown
- 💬 **Ask questions** — get answers grounded in your documents, not hallucinated
- 📎 **Source citations** — every answer shows which documents it used
- 🗂️ **Document manager** — add and remove indexed files at any time
- 🌑 **Beautiful dark UI** — React frontend, fully responsive
- 🔒 **100% local** — all inference runs on your server, nothing leaves your network

---

## Architecture

```
┌─────────────────────────────────────────┐
│         Windows Laptop                  │
│   Browser → http://localhost:8080       │
│   SSH client (tunnel manager)           │
└──────────┬──────────────────────────────┘
           │  ssh -R 1080 -L 8080:localhost:8080
           │  (SOCKS5 out + port 8080 in)
           ▼
┌─────────────────────────────────────────┐
│   S1 — Relay Server                    │
│   • Receives SOCKS5 tunnel from laptop  │
│   • Forwards port 8080 → S2             │
│   • Acts as SSH jump host               │
└──────────┬──────────────────────────────┘
           │  ssh -L 8080:localhost:8080
           ▼
┌─────────────────────────────────────────────────────────────┐
│   S2 — Application Server (RHEL9, IPv6-only, 64GB RAM)    │
│                                                             │
│  ┌─────────────────────────────────────────────────────┐   │
│  │  Nginx :8080                                        │   │
│  │  • Serves React frontend (static files)             │   │
│  │  • Proxies /api/* → FastAPI                         │   │
│  └────────────────────┬────────────────────────────────┘   │
│                       │                                     │
│  ┌────────────────────▼────────────────────────────────┐   │
│  │  FastAPI + Uvicorn :8010                            │   │
│  │  • POST /upload   → ingest documents                │   │
│  │  • POST /query    → RAG pipeline                    │   │
│  │  • GET  /documents → list indexed docs              │   │
│  │  • DELETE /documents/{name} → remove doc            │   │
│  └──────────┬──────────────────────┬───────────────────┘   │
│             │                      │                        │
│  ┌──────────▼──────────┐  ┌────────▼──────────────────┐   │
│  │  Ollama :11434      │  │  ChromaDB                  │   │
│  │  • mistral:7b       │  │  • Stores text chunks      │   │
│  │    (chat + RAG)     │  │  • Stores embeddings       │   │
│  │  • nomic-embed-text │  │  • Cosine similarity       │   │
│  │    (embeddings)     │  │    search (top-k)          │   │
│  └─────────────────────┘  └───────────────────────────┘   │
└─────────────────────────────────────────────────────────────┘
```

---

## Technology Stack

| Layer | Technology | Why |
|---|---|---|
| **LLM Runtime** | [Ollama](https://ollama.ai) | Runs open-source LLMs locally via a clean REST API. No GPU required — runs on CPU. |
| **Chat Model** | `mistral:7b-instruct` (Q4 GGUF, 4.4GB) | Instruction-tuned model — follows prompts, answers questions, stays grounded in context. |
| **Embedding Model** | `nomic-embed-text` (274MB) | Converts text to 768-dimensional vectors for semantic similarity search. |
| **Vector Database** | [ChromaDB](https://www.trychroma.com) | Pure Python, embedded, persists to disk. No separate database server needed. |
| **Backend** | [FastAPI](https://fastapi.tiangolo.com) + [Uvicorn](https://www.uvicorn.org) | Async Python web framework. Handles file uploads, embedding, retrieval, and LLM calls. |
| **Frontend** | [React](https://react.dev) + [Vite](https://vitejs.dev) | Fast, modern UI. Chat interface + document manager in a single-page app. |
| **Web Server** | [Nginx](https://nginx.org) | Serves the React build as static files and reverse-proxies API calls to FastAPI. |
| **Tunneling** | OpenSSH port forwarding | Makes the air-gapped server accessible from the laptop browser through a multi-hop chain. |

---

## RAG Pipeline — How It Works

### Document Ingestion (Upload)

```
User uploads file
       ↓
FastAPI extracts text
  • PDF → pypdf
  • TXT / MD → plain read
       ↓
Text split into chunks
  • 500 words per chunk
  • 50-word overlap (preserves context at boundaries)
       ↓
Each chunk → nomic-embed-text → 768-dim float vector
       ↓
Chunks + vectors + metadata stored in ChromaDB
```

### Query Flow (Ask a Question)

```
User types question
       ↓
FastAPI embeds question → 768-dim query vector
       ↓
ChromaDB cosine similarity search → top-5 most relevant chunks
       ↓
FastAPI builds RAG prompt:
  [System instruction]
  [Retrieved chunks as context]
  [User question]
       ↓
Prompt sent to mistral:7b → streamed answer
       ↓
Response returned to browser:
  • Answer text (rendered as Markdown)
  • Source document names
  • Number of chunks used
```

The key insight of RAG: the LLM never needs to memorise your documents. Instead, relevant passages are retrieved and injected into the prompt at query time. This means the model always answers from your actual content, not from its training data.

---

## Infrastructure Challenges Solved

This project was built on a restrictive, non-standard environment. Here's what had to be worked around:

### No DNS on S2
`/etc/resolv.conf` was empty. Go binaries (like Ollama) use the system DNS resolver directly and cannot use the SOCKS5 proxy's DNS. `curl` worked because `socks5h://` resolves DNS remotely. **Fix**: Resolved hostnames on the Windows laptop using `nslookup`, then hardcoded IPv6 addresses in `/etc/hosts` on S2.

### S2 is IPv6-only
IPv4 addresses gave "network is unreachable". **Fix**: Used only IPv6 addresses in `/etc/hosts`, bound Uvicorn to `::` (all IPv6 interfaces), and configured Nginx to proxy to `[::1]:8010`.

### Ollama ignores HTTP proxy for blob downloads
Ollama's Go HTTP client respects the proxy for manifest fetches but not for blob downloads from Cloudflare R2. Setting `HTTP_PROXY` / `HTTPS_PROXY` was not enough. **Fix**: Downloaded GGUF model files directly via `curl --proxy socks5h://[::1]:1080` and imported them into Ollama using a `Modelfile`.

### ChromaDB requires SQLite ≥ 3.35
RHEL8 ships with an older SQLite that ChromaDB refuses to use. **Fix**: Installed `pysqlite3-binary` (bundles its own modern SQLite) and monkey-patched Python's `sqlite3` module before ChromaDB imports it — added to the top of `main.py`:

```python
__import__('pysqlite3')
import sys
sys.modules['sqlite3'] = sys.modules.pop('pysqlite3')
```

### Port conflicts
Default ports 8001 and 8002 were already in use by other services. **Fix**: Scanned free ports and used 8010 for Uvicorn.

---

## Python Dependencies

```
fastapi            # Web framework
uvicorn            # ASGI server
chromadb           # Vector database
pypdf              # PDF text extraction
python-multipart   # Multipart file upload support
httpx              # Async HTTP client (calls Ollama API)
pysqlite3-binary   # Modern SQLite bundled — required on RHEL8
```

---

## Project Structure

```
rag-app/
├── backend/
│   └── main.py          # FastAPI app — all RAG logic
├── frontend/
│   ├── src/
│   │   ├── App.jsx      # React UI (chat + document manager)
│   │   ├── App.css      # Dark theme styles
│   │   └── main.jsx     # React entry point
│   ├── package.json
│   └── vite.config.js
├── .gitignore
└── README.md
```

Data directories (not in repo):
```
/app3/rag-app/chroma_db/      # ChromaDB vector store (persisted)
/app3/ollama/models/          # Downloaded GGUF model files
/app3/rag-app/frontend/dist/  # Built React app (served by Nginx)
```

---

## Startup Sequence

```bash
# 1. Windows — open tunnel (SOCKS5 internet out + port 8080 browser in)
ssh -R 1080 -L 8080:localhost:8080 -N root@<S1-IP>

# 2. S1 — forward port 8080 to S2
ssh -L 8080:localhost:8080 -N -f root@<S2-IP>

# 3. S2 — borrow S1's internet tunnel
ssh -L 1080:localhost:1080 -N -f root@<S1-IP>

# 4. S2 — start Ollama
ollama serve &

# 5. S2 — start FastAPI backend
cd /app3/rag-app/backend
uvicorn main:app --host "::" --port 8010 &

# 6. S2 — ensure Nginx is running
systemctl restart nginx
```

Then open **http://localhost:8080** in your browser on the Windows laptop.

---

## Hardware

Built and tested on:
- **CPU**: AMD EPYC 9654 — 48 cores / 96 threads (dual socket)
- **RAM**: 64GB
- **Disk**: 50GB free on `/app3`
- **OS**: RHEL9
- **Network**: IPv6-only, no direct internet, no DNS

With this hardware, `mistral:7b` runs entirely in RAM and inference is fast even on CPU.

---

## Why Local RAG?

- **Privacy** — your documents never leave your server
- **Air-gap friendly** — works with no internet after initial setup
- **No API costs** — unlimited queries, no token limits
- **No data retention risk** — nothing sent to third-party LLM providers
- **Full control** — swap models, tune chunking, extend the API

---

*First project. Built from scratch on a corporate air-gapped server with Zscaler SSL inspection, IPv6-only networking, no DNS, and no admin rights on the laptop. Sometimes the environment IS the challenge.*
