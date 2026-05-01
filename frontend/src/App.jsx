import "./App.css";
import { useState, useEffect, useRef } from "react";
import axios from "axios";
import ReactMarkdown from "react-markdown";

const API = "/api";

function App() {
  const [tab, setTab] = useState("chat");
  const [messages, setMessages] = useState([
    { role: "assistant", text: "👋 This is AVInoX. Let's begin." }
  ]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [docs, setDocs] = useState([]);
  const [totalChunks, setTotalChunks] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState("");
  const [uploadError, setUploadError] = useState(false);
  const bottomRef = useRef(null);

  const fetchDocs = async () => {
    try {
      const r = await axios.get(`${API}/documents`);
      setDocs(r.data.documents);
      setTotalChunks(r.data.total_chunks);
    } catch {}
  };

  useEffect(() => { fetchDocs(); }, []);
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);

  const sendMessage = async () => {
    if (!input.trim() || loading) return;
    const q = input.trim();
    setInput("");
    setMessages(m => [...m, { role: "user", text: q }]);
    setLoading(true);
    try {
      const r = await axios.post(`${API}/query`, { question: q });
      setMessages(m => [...m, {
        role: "assistant",
        text: r.data.answer,
        sources: r.data.sources,
        chunks: r.data.chunks_used
      }]);
    } catch {
      setMessages(m => [...m, { role: "assistant", text: "❌ Error contacting backend.", error: true }]);
    }
    setLoading(false);
  };

  const uploadFile = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setUploading(true);
    setUploadMsg("");
    setUploadError(false);
    const form = new FormData();
    form.append("file", file);
    try {
      const r = await axios.post(`${API}/upload`, form);
      setUploadMsg(r.data.message || r.data.error);
      setUploadError(!!r.data.error);
      fetchDocs();
    } catch {
      setUploadMsg("Upload failed.");
      setUploadError(true);
    }
    setUploading(false);
    e.target.value = "";
  };

  const deleteDoc = async (name) => {
    await axios.delete(`${API}/documents/${encodeURIComponent(name)}`);
    fetchDocs();
  };

  return (
    <div className="app">
      <header>
        <div className="logo">
          <span className="logo-icon">⚡</span>
          <span className="logo-text">AVInoX</span>
          <span className="logo-badge">S2 · Mistral 7B</span>
        </div>
        <nav>
          <button className={tab === "chat" ? "active" : ""} onClick={() => setTab("chat")}>
            💬 Chat
          </button>
          <button className={tab === "documents" ? "active" : ""} onClick={() => setTab("documents")}>
            📁 Documents {docs.length > 0 && <span className="badge">{docs.length}</span>}
          </button>
        </nav>
      </header>

      {tab === "chat" && (
        <div className="chat-container">
          <div className="messages">
            {messages.map((m, i) => (
              <div key={i} className={`msg ${m.role} ${m.error ? "error" : ""}`}>
                <div className="avatar">{m.role === "user" ? "U" : "AI"}</div>
                <div className="bubble-wrap">
                  <div className="bubble">
                    <ReactMarkdown>{m.text}</ReactMarkdown>
                  </div>
                  {m.sources?.length > 0 && (
                    <div className="sources">
                      <span className="sources-label">📎 Sources:</span>
                      {m.sources.map((s, j) => (
                        <span key={j} className="source-tag">{s}</span>
                      ))}
                      <span className="chunks-info">{m.chunks} chunks used</span>
                    </div>
                  )}
                </div>
              </div>
            ))}
            {loading && (
              <div className="msg assistant">
                <div className="avatar">AI</div>
                <div className="bubble-wrap">
                  <div className="bubble thinking">
                    <span /><span /><span />
                  </div>
                </div>
              </div>
            )}
            <div ref={bottomRef} />
          </div>
          <div className="input-area">
            <div className="input-row">
              <input
                value={input}
                onChange={e => setInput(e.target.value)}
                onKeyDown={e => e.key === "Enter" && !e.shiftKey && sendMessage()}
                placeholder="Ask anything about your documents…"
                disabled={loading}
              />
              <button className="send-btn" onClick={sendMessage} disabled={loading || !input.trim()}>
                {loading ? "⏳" : "➤"}
              </button>
            </div>
            <div className="input-hint">Press Enter to send · {docs.length} documents indexed · {totalChunks} chunks</div>
          </div>
        </div>
      )}

      {tab === "documents" && (
        <div className="docs-container">
          <div className="docs-header">
            <h2>Document Library</h2>
            <p>{docs.length} documents · {totalChunks} total chunks indexed</p>
          </div>
          <div className="upload-area">
            <label className={`upload-btn ${uploading ? "uploading" : ""}`}>
              <span>{uploading ? "⏳ Indexing…" : "＋ Upload Document"}</span>
              <small>PDF, TXT, MD supported</small>
              <input type="file" accept=".pdf,.txt,.md" onChange={uploadFile} hidden disabled={uploading} />
            </label>
            {uploadMsg && (
              <div className={`upload-msg ${uploadError ? "error" : "success"}`}>
                {uploadError ? "❌" : "✅"} {uploadMsg}
              </div>
            )}
          </div>
          <div className="doc-list">
            {docs.length === 0 && (
              <div className="empty-state">
                <div className="empty-icon">📄</div>
                <p>No documents indexed yet</p>
                <small>Upload a PDF, TXT, or MD file to get started</small>
              </div>
            )}
            {docs.map(d => (
              <div key={d} className="doc-item">
                <div className="doc-info">
                  <span className="doc-icon">📄</span>
                  <span className="doc-name">{d}</span>
                </div>
                <button className="del-btn" onClick={() => deleteDoc(d)}>Remove</button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
