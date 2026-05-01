__import__('pysqlite3')
import sys
sys.modules['sqlite3'] = sys.modules.pop('pysqlite3')
from fastapi import FastAPI, UploadFile, File
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import chromadb
import httpx
import tempfile
import os
from pypdf import PdfReader

app = FastAPI(title="RAG API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# ChromaDB persisted to app3
chroma = chromadb.PersistentClient(path="/app3/rag-app/chroma_db")
collection = chroma.get_or_create_collection("documents")

OLLAMA_URL = "http://localhost:11434"
EMBED_MODEL = "nomic-embed-text"
CHAT_MODEL = "mistral"


def get_embedding(text: str):
    r = httpx.post(
        f"{OLLAMA_URL}/api/embeddings",
        json={"model": EMBED_MODEL, "prompt": text},
        timeout=30,
    )
    return r.json()["embedding"]


def chunk_text(text: str, size: int = 500, overlap: int = 50):
    words = text.split()
    chunks, i = [], 0
    while i < len(words):
        chunks.append(" ".join(words[i:i+size]))
        i += size - overlap
    return chunks


@app.get("/health")
async def health():
    return {"status": "ok", "embed_model": EMBED_MODEL, "chat_model": CHAT_MODEL}


@app.post("/upload")
async def upload_document(file: UploadFile = File(...)):
    suffix = os.path.splitext(file.filename)[1].lower()
    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
        tmp.write(await file.read())
        tmp_path = tmp.name

    if suffix == ".pdf":
        reader = PdfReader(tmp_path)
        text = "\n".join(p.extract_text() or "" for p in reader.pages)
    else:
        with open(tmp_path, "r", errors="ignore") as f:
            text = f.read()

    os.unlink(tmp_path)

    if not text.strip():
        return {"error": "Could not extract text from file"}

    chunks = chunk_text(text)
    embeddings = [get_embedding(c) for c in chunks]

    # Delete existing chunks for this file first
    existing = collection.get()
    ids_to_delete = [
        existing["ids"][i]
        for i, m in enumerate(existing["metadatas"])
        if m["source"] == file.filename
    ]
    if ids_to_delete:
        collection.delete(ids=ids_to_delete)

    ids = [f"{file.filename}::{i}" for i in range(len(chunks))]
    collection.add(
        ids=ids,
        embeddings=embeddings,
        documents=chunks,
        metadatas=[{"source": file.filename, "chunk": i} for i in range(len(chunks))],
    )
    return {"message": f"Indexed {len(chunks)} chunks from {file.filename}"}


class QueryRequest(BaseModel):
    question: str
    top_k: int = 5


@app.post("/query")
async def query(req: QueryRequest):
    q_emb = get_embedding(req.question)
    results = collection.query(query_embeddings=[q_emb], n_results=req.top_k)

    if not results["documents"][0]:
        return {"answer": "No relevant documents found. Please upload some documents first.", "sources": []}

    context = "\n\n---\n\n".join(results["documents"][0])
    sources = list(set(m["source"] for m in results["metadatas"][0]))

    prompt = f"""You are a helpful assistant specialized in RAG and log analysis.
Answer the question using ONLY the context provided below.
If the context does not contain enough information, say so clearly.

Context:
{context}

Question: {req.question}

Answer:"""

    response = httpx.post(
        f"{OLLAMA_URL}/api/generate",
        json={"model": CHAT_MODEL, "prompt": prompt, "stream": False},
        timeout=120,
    )
    answer = response.json().get("response", "No response from model.")
    return {
        "answer": answer,
        "sources": sources,
        "chunks_used": len(results["documents"][0])
    }


@app.get("/documents")
async def list_documents():
    data = collection.get()
    if not data["metadatas"]:
        return {"documents": [], "total_chunks": 0}
    sources = list(set(m["source"] for m in data["metadatas"]))
    return {"documents": sources, "total_chunks": len(data["ids"])}


@app.delete("/documents/{filename}")
async def delete_document(filename: str):
    data = collection.get()
    ids_to_delete = [
        data["ids"][i]
        for i, m in enumerate(data["metadatas"])
        if m["source"] == filename
    ]
    if ids_to_delete:
        collection.delete(ids=ids_to_delete)
    return {"deleted": len(ids_to_delete), "filename": filename}
