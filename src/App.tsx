import {
  Archive,
  Building2,
  Check,
  ChevronRight,
  Download,
  FilePlus2,
  FileText,
  FolderPlus,
  Moon,
  MoreVertical,
  PanelRightOpen,
  Pencil,
  Search,
  Settings as SettingsIcon,
  Sun,
  Trash2,
  UploadCloud,
  X
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api } from "./lib/api";
import type { DocumentRecord, Folder, Settings } from "./lib/types";

const folderColors = ["#2563eb", "#0f766e", "#7c3aed", "#c2410c", "#be123c"];

function formatSize(bytes: number) {
  if (!bytes) return "Demo";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("es-DO", { day: "2-digit", month: "short", year: "numeric" }).format(new Date(value));
}

function PreviewPage() {
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const id = new URLSearchParams(window.location.search).get("id");

  useEffect(() => {
    api.listDocuments(null, "").then(setDocuments).catch(console.error);
  }, []);

  const document = documents.find((item) => item.id === id);
  const isPdf = document?.mimeType === "application/pdf";

  return (
    <main className="preview-page">
      <header className="preview-header">
        <div>
          <span>Vista previa</span>
          <h1>{document?.title || "Documento"}</h1>
        </div>
        <button className="icon-button" onClick={() => window.close()} title="Cerrar">
          <X size={18} />
        </button>
      </header>
      <section className="preview-surface">
        {document && isPdf && document.storedPath ? (
          <iframe title={document.title} src={api.fileUrl(document.storedPath)} />
        ) : (
          <div className="empty-preview">
            <FileText size={42} />
            <h2>{document?.originalName || "Sin documento cargado"}</h2>
            <p>La vista previa embebida está disponible para PDF importados en la app Tauri.</p>
          </div>
        )}
      </section>
    </main>
  );
}

function App() {
  const [folders, setFolders] = useState<Folder[]>([]);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [selectedDocumentId, setSelectedDocumentId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [settings, setSettings] = useState<Settings>({
    theme: "system",
    accent: "#2563eb",
    defaultExportDir: null,
    compactMode: false
  });
  const [folderDraft, setFolderDraft] = useState({ name: "", color: folderColors[0] });
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [documentDraft, setDocumentDraft] = useState({ title: "", tags: "", notes: "" });
  const [status, setStatus] = useState("Listo");
  const [isDropping, setIsDropping] = useState(false);
  const [showSettings, setShowSettings] = useState(false);

  if (window.location.pathname === "/preview") return <PreviewPage />;

  const selectedDocument = documents.find((document) => document.id === selectedDocumentId) || documents[0] || null;
  const totalSize = documents.reduce((sum, document) => sum + document.sizeBytes, 0);
  const currentFolder = folders.find((folder) => folder.id === selectedFolder) || null;
  const isDark = settings.theme === "dark";

  const filteredFolderName = useMemo(() => currentFolder?.name || "Todos los documentos", [currentFolder]);

  async function refresh() {
    const [nextFolders, nextDocuments, nextSettings] = await Promise.all([
      api.listFolders(),
      api.listDocuments(selectedFolder, query),
      api.getSettings()
    ]);
    setFolders(nextFolders);
    setDocuments(nextDocuments);
    setSettings(nextSettings);
    setSelectedDocumentId((current) => current && nextDocuments.some((document) => document.id === current) ? current : nextDocuments[0]?.id || null);
  }

  useEffect(() => {
    refresh().catch((error) => setStatus(String(error)));
  }, [selectedFolder, query]);

  useEffect(() => {
    document.documentElement.dataset.theme = isDark ? "dark" : "light";
    document.documentElement.style.setProperty("--accent", settings.accent);
  }, [isDark, settings.accent]);

  useEffect(() => {
    if (!selectedDocument) return;
    setDocumentDraft({
      title: selectedDocument.title,
      tags: selectedDocument.tags,
      notes: selectedDocument.notes
    });
  }, [selectedDocument?.id]);

  useEffect(() => {
    if (!api.isTauri) return;
    let unlisten: (() => void) | undefined;
    import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<{ paths: string[] }>("tauri://drag-drop", async (event) => {
          setIsDropping(false);
          await importPaths(event.payload.paths);
        })
      )
      .then((handler) => {
        unlisten = handler;
      })
      .catch(console.error);
    return () => unlisten?.();
  }, [selectedFolder]);

  async function saveSettings(next: Settings) {
    setSettings(next);
    await api.saveSettings(next);
  }

  async function createOrUpdateFolder() {
    if (!folderDraft.name.trim()) return;
    if (editingFolderId) {
      await api.updateFolder(editingFolderId, { name: folderDraft.name, parentId: null, color: folderDraft.color });
      setStatus("Carpeta actualizada");
    } else {
      await api.createFolder({ name: folderDraft.name, parentId: null, color: folderDraft.color });
      setStatus("Carpeta creada");
    }
    setFolderDraft({ name: "", color: folderColors[0] });
    setEditingFolderId(null);
    await refresh();
  }

  async function deleteFolder(id: string) {
    await api.deleteFolder(id);
    if (selectedFolder === id) setSelectedFolder(null);
    setStatus("Carpeta eliminada");
    await refresh();
  }

  function editFolder(folder: Folder) {
    setEditingFolderId(folder.id);
    setFolderDraft({ name: folder.name, color: folder.color });
  }

  async function importPaths(paths: string[]) {
    if (!paths.length) return;
    setStatus(`Importando ${paths.length} archivo(s)...`);
    for (const sourcePath of paths) {
      await api.createDocument({ sourcePath, folderId: selectedFolder });
    }
    setStatus("Documentos importados");
    await refresh();
  }

  async function pickFiles() {
    if (api.isTauri) {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const selected = await open({ multiple: true, directory: false });
      const paths = Array.isArray(selected) ? selected : selected ? [selected] : [];
      await importPaths(paths);
      return;
    }
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.onchange = async () => {
      await importPaths(Array.from(input.files || []).map((file) => file.name));
    };
    input.click();
  }

  async function saveDocument() {
    if (!selectedDocument) return;
    await api.updateDocument({
      id: selectedDocument.id,
      folderId: selectedDocument.folderId,
      title: documentDraft.title,
      tags: documentDraft.tags,
      notes: documentDraft.notes
    });
    setStatus("Metadata guardada");
    await refresh();
  }

  async function deleteDocument(id: string) {
    await api.deleteDocument(id);
    setStatus("Documento eliminado");
    await refresh();
  }

  async function exportZip() {
    let target = settings.defaultExportDir
      ? `${settings.defaultExportDir}\\documentos-${Date.now()}.zip`
      : `documentos-${Date.now()}.zip`;
    if (api.isTauri) {
      const { save } = await import("@tauri-apps/plugin-dialog");
      const selected = await save({
        title: "Exportar documentos",
        defaultPath: target,
        filters: [{ name: "ZIP", extensions: ["zip"] }]
      });
      if (!selected) return;
      target = selected;
    }
    const exportedPath = await api.exportZip(target, documents.map((document) => document.id));
    setStatus(`ZIP exportado: ${exportedPath}`);
  }

  return (
    <main className={`app-shell ${settings.compactMode ? "compact" : ""}`}>
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <Building2 size={22} />
          </div>
          <div>
            <strong>Gestor Empresarial</strong>
            <span>{api.isTauri ? "Tauri + SQLite" : "Modo demo web"}</span>
          </div>
        </div>

        <button className={`folder-item ${selectedFolder === null ? "active" : ""}`} onClick={() => setSelectedFolder(null)}>
          <span className="folder-color all" />
          <span>Todos</span>
          <b>{folders.reduce((sum, folder) => sum + folder.documentCount, 0)}</b>
        </button>

        <div className="folder-list">
          {folders.map((folder) => (
            <div key={folder.id} className={`folder-row ${selectedFolder === folder.id ? "active" : ""}`}>
              <button className="folder-item" onClick={() => setSelectedFolder(folder.id)}>
                <span className="folder-color" style={{ background: folder.color }} />
                <span>{folder.name}</span>
                <b>{folder.documentCount}</b>
              </button>
              <button className="ghost-icon" onClick={() => editFolder(folder)} title="Editar carpeta">
                <Pencil size={15} />
              </button>
              <button className="ghost-icon danger" onClick={() => deleteFolder(folder.id)} title="Eliminar carpeta">
                <Trash2 size={15} />
              </button>
            </div>
          ))}
        </div>

        <div className="folder-form">
          <div className="color-row">
            {folderColors.map((color) => (
              <button
                key={color}
                className={`color-dot ${folderDraft.color === color ? "selected" : ""}`}
                style={{ background: color }}
                onClick={() => setFolderDraft((draft) => ({ ...draft, color }))}
                title={color}
              />
            ))}
          </div>
          <div className="inline-input">
            <input
              value={folderDraft.name}
              placeholder="Nueva carpeta"
              onChange={(event) => setFolderDraft((draft) => ({ ...draft, name: event.target.value }))}
              onKeyDown={(event) => event.key === "Enter" && createOrUpdateFolder()}
            />
            <button className="icon-button primary" onClick={createOrUpdateFolder} title={editingFolderId ? "Guardar" : "Crear carpeta"}>
              {editingFolderId ? <Check size={18} /> : <FolderPlus size={18} />}
            </button>
          </div>
        </div>
      </aside>

      <section
        className={`workspace ${isDropping ? "dropping" : ""}`}
        onDragOver={(event) => {
          event.preventDefault();
          setIsDropping(true);
        }}
        onDragLeave={() => setIsDropping(false)}
        onDrop={async (event) => {
          event.preventDefault();
          setIsDropping(false);
          if (!api.isTauri) await importPaths(Array.from(event.dataTransfer.files).map((file) => file.name));
        }}
      >
        <header className="topbar">
          <div>
            <div className="breadcrumb">
              Documentos <ChevronRight size={14} /> {filteredFolderName}
            </div>
            <h1>Repositorio documental</h1>
          </div>
          <div className="top-actions">
            <button className="pill-button" onClick={pickFiles}>
              <FilePlus2 size={17} /> Importar
            </button>
            <button className="pill-button secondary" onClick={exportZip}>
              <Archive size={17} /> Exportar ZIP
            </button>
            <button className="icon-button" onClick={() => setShowSettings((value) => !value)} title="Configuracion">
              <SettingsIcon size={18} />
            </button>
          </div>
        </header>

        <section className="stats-grid">
          <article>
            <span>Documentos</span>
            <strong>{documents.length}</strong>
          </article>
          <article>
            <span>Carpetas</span>
            <strong>{folders.length}</strong>
          </article>
          <article>
            <span>Almacenado</span>
            <strong>{formatSize(totalSize)}</strong>
          </article>
        </section>

        <section className="content-grid">
          <div className="document-panel">
            <div className="panel-toolbar">
              <label className="search-box">
                <Search size={17} />
                <input value={query} placeholder="Buscar por titulo, etiqueta o nota" onChange={(event) => setQuery(event.target.value)} />
              </label>
              <button className="icon-button" onClick={pickFiles} title="Subir archivo">
                <UploadCloud size={18} />
              </button>
            </div>

            <div className="drop-zone">
              <UploadCloud size={22} />
              <span>Arrastra archivos aqui o usa Importar</span>
            </div>

            <div className="document-list">
              {documents.map((document) => (
                <button
                  key={document.id}
                  className={`document-row ${selectedDocument?.id === document.id ? "active" : ""}`}
                  onClick={() => setSelectedDocumentId(document.id)}
                >
                  <div className="doc-icon">
                    <FileText size={20} />
                  </div>
                  <div>
                    <strong>{document.title}</strong>
                    <span>{document.originalName}</span>
                  </div>
                  <small>{formatDate(document.updatedAt)}</small>
                  <small>{formatSize(document.sizeBytes)}</small>
                </button>
              ))}
              {!documents.length && (
                <div className="empty-state">
                  <FileText size={32} />
                  <strong>No hay documentos en esta vista</strong>
                  <span>Importa archivos o cambia la busqueda.</span>
                </div>
              )}
            </div>
          </div>

          <aside className="detail-panel">
            {selectedDocument ? (
              <>
                <div className="detail-head">
                  <div className="doc-large">
                    <FileText size={26} />
                  </div>
                  <button className="icon-button" onClick={() => api.openPreviewWindow(selectedDocument)} title="Abrir en ventana">
                    <PanelRightOpen size={18} />
                  </button>
                </div>
                <label>
                  Titulo
                  <input value={documentDraft.title} onChange={(event) => setDocumentDraft((draft) => ({ ...draft, title: event.target.value }))} />
                </label>
                <label>
                  Etiquetas
                  <input value={documentDraft.tags} onChange={(event) => setDocumentDraft((draft) => ({ ...draft, tags: event.target.value }))} />
                </label>
                <label>
                  Notas
                  <textarea value={documentDraft.notes} onChange={(event) => setDocumentDraft((draft) => ({ ...draft, notes: event.target.value }))} />
                </label>
                <div className="metadata">
                  <span>Tipo</span>
                  <b>{selectedDocument.mimeType}</b>
                  <span>Tamano</span>
                  <b>{formatSize(selectedDocument.sizeBytes)}</b>
                  <span>Actualizado</span>
                  <b>{formatDate(selectedDocument.updatedAt)}</b>
                </div>
                <div className="detail-actions">
                  <button className="pill-button" onClick={saveDocument}>
                    <Check size={17} /> Guardar
                  </button>
                  <button className="pill-button danger" onClick={() => deleteDocument(selectedDocument.id)}>
                    <Trash2 size={17} /> Eliminar
                  </button>
                </div>
                <div className="pdf-preview">
                  {selectedDocument.mimeType === "application/pdf" && selectedDocument.storedPath ? (
                    <iframe title={selectedDocument.title} src={api.fileUrl(selectedDocument.storedPath)} />
                  ) : (
                    <div>
                      <MoreVertical size={20} />
                      <span>Preview PDF disponible para archivos PDF.</span>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="empty-state detail-empty">
                <FileText size={36} />
                <strong>Selecciona un documento</strong>
                <span>Su metadata y vista previa apareceran aqui.</span>
              </div>
            )}
          </aside>
        </section>
      </section>

      {showSettings && (
        <aside className="settings-drawer">
          <div className="drawer-head">
            <h2>Configuracion local</h2>
            <button className="icon-button" onClick={() => setShowSettings(false)} title="Cerrar">
              <X size={18} />
            </button>
          </div>
          <label>
            Tema
            <div className="segmented">
              <button className={settings.theme === "light" ? "active" : ""} onClick={() => saveSettings({ ...settings, theme: "light" })}>
                <Sun size={16} /> Claro
              </button>
              <button className={settings.theme === "dark" ? "active" : ""} onClick={() => saveSettings({ ...settings, theme: "dark" })}>
                <Moon size={16} /> Oscuro
              </button>
            </div>
          </label>
          <label>
            Acento
            <input type="color" value={settings.accent} onChange={(event) => saveSettings({ ...settings, accent: event.target.value })} />
          </label>
          <label className="toggle">
            <input
              type="checkbox"
              checked={settings.compactMode}
              onChange={(event) => saveSettings({ ...settings, compactMode: event.target.checked })}
            />
            Modo compacto
          </label>
          <p>{status}</p>
        </aside>
      )}
    </main>
  );
}

export default App;
