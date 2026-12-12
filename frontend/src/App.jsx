import { useCallback, useEffect, useState } from "react";
import { deleteDocument, getDocument, listDocuments, uploadDocument } from "./api/client.js";
import DocumentList from "./components/DocumentList.jsx";
import DocumentViewer from "./components/DocumentViewer.jsx";
import UploadDropzone from "./components/UploadDropzone.jsx";

// The open document is kept in the URL (?doc=<id>) so refresh and bookmarks work.
function readDocParam() {
  return new URLSearchParams(window.location.search).get("doc");
}

function writeDocParam(id) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("doc", id);
  else url.searchParams.delete("doc");
  window.history.replaceState(null, "", url);
}

export default function App() {
  const [documents, setDocuments] = useState([]);
  const [selected, setSelected] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [error, setError] = useState(null);

  const refreshList = useCallback(async () => {
    try {
      setDocuments(await listDocuments());
    } catch (err) {
      setError(err.message);
    }
  }, []);

  const showDocument = useCallback((doc) => {
    setSelected(doc);
    writeDocParam(doc?.id ?? null);
  }, []);

  const openDocument = useCallback(
    async (id) => {
      setLoadingDoc(true);
      setError(null);
      try {
        showDocument(await getDocument(id));
      } catch (err) {
        if (err.status === 404) writeDocParam(null);
        setError(err.status === 404 ? "That document no longer exists." : err.message);
      } finally {
        setLoadingDoc(false);
      }
    },
    [showDocument],
  );

  useEffect(() => {
    refreshList();
    const id = readDocParam();
    if (id) openDocument(id);
  }, [refreshList, openDocument]);

  // Keep the library's progress display current as positions are saved.
  const handleProgress = useCallback((docId, saved) => {
    setDocuments((docs) =>
      docs.map((d) =>
        d.id === docId
          ? { ...d, progress_percent: saved.percent, last_mode: saved.mode, last_read_at: saved.updated_at }
          : d,
      ),
    );
  }, []);

  async function handleUpload(file) {
    setUploading(true);
    setError(null);
    try {
      showDocument(await uploadDocument(file));
      await refreshList();
    } finally {
      setUploading(false);
    }
  }

  function handleSelect(id) {
    if (selected?.id !== id) openDocument(id);
  }

  async function handleDelete(doc) {
    if (!window.confirm(`Delete "${doc.filename}"? This cannot be undone.`)) return;
    try {
      await deleteDocument(doc.id);
      if (selected?.id === doc.id) showDocument(null);
      await refreshList();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="layout">
      <aside className="sidebar">
        <h1 className="brand">ReadLess <span>AI</span></h1>
        <p className="muted small">Read, listen to, or watch your documents.</p>
        <UploadDropzone onUpload={handleUpload} busy={uploading} />
        <h3 className="section-title">Your documents</h3>
        <DocumentList
          documents={documents}
          selectedId={selected?.id}
          onSelect={handleSelect}
          onDelete={handleDelete}
        />
      </aside>
      <main className="content">
        {error && <p className="error banner" role="alert">{error}</p>}
        {loadingDoc ? (
          <p className="muted center-msg">Loading…</p>
        ) : selected ? (
          <DocumentViewer
            key={selected.id}
            document={selected}
            onProgress={(saved) => handleProgress(selected.id, saved)}
          />
        ) : (
          <div className="empty">
            <h2>Upload a PDF to get started</h2>
            <p className="muted">Its original text will appear here, page by page.</p>
          </div>
        )}
      </main>
    </div>
  );
}
