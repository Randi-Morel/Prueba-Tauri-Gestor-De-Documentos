import { convertFileSrc, invoke, isTauri as coreIsTauri } from "@tauri-apps/api/core";
import type { DocumentInput, DocumentRecord, Folder, FolderInput, Settings } from "./types";

const isTauri = coreIsTauri();

const demoFolders: Folder[] = [
  {
    id: "legal",
    name: "Legal y contratos",
    parentId: null,
    color: "#2563eb",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    documentCount: 2
  },
  {
    id: "cae",
    name: "CAE y proveedores",
    parentId: null,
    color: "#0f766e",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    documentCount: 3
  }
];

let demoDocuments: DocumentRecord[] = [
  {
    id: "doc-1",
    folderId: "cae",
    title: "Certificado de cumplimiento CAE",
    originalName: "certificado-cae.pdf",
    storedPath: "",
    mimeType: "application/pdf",
    sizeBytes: 843_120,
    tags: "CAE, proveedor, vigente",
    notes: "Documento de ejemplo para revisar el flujo visual.",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  },
  {
    id: "doc-2",
    folderId: "legal",
    title: "Contrato marco 2026",
    originalName: "contrato-marco.docx",
    storedPath: "",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    sizeBytes: 1_240_310,
    tags: "legal, contrato",
    notes: "Pendiente de firma.",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  }
];

let demoSettings: Settings = {
  theme: "system",
  accent: "#2563eb",
  defaultExportDir: null,
  compactMode: false
};

const wait = () => new Promise((resolve) => window.setTimeout(resolve, 140));

export const api = {
  isTauri,
  async listFolders(): Promise<Folder[]> {
    if (isTauri) return invoke("list_folders");
    await wait();
    return demoFolders.map((folder) => ({
      ...folder,
      documentCount: demoDocuments.filter((document) => document.folderId === folder.id).length
    }));
  },
  async createFolder(input: FolderInput): Promise<Folder> {
    if (isTauri) return invoke("create_folder", { input });
    await wait();
    const folder: Folder = {
      id: crypto.randomUUID(),
      ...input,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      documentCount: 0
    };
    demoFolders.unshift(folder);
    return folder;
  },
  async updateFolder(id: string, input: FolderInput): Promise<void> {
    if (isTauri) return invoke("update_folder", { id, input });
    await wait();
    const index = demoFolders.findIndex((folder) => folder.id === id);
    if (index >= 0) demoFolders[index] = { ...demoFolders[index], ...input, updatedAt: new Date().toISOString() };
  },
  async deleteFolder(id: string): Promise<void> {
    if (isTauri) return invoke("delete_folder", { id });
    await wait();
    const index = demoFolders.findIndex((folder) => folder.id === id);
    if (index >= 0) demoFolders.splice(index, 1);
    demoDocuments = demoDocuments.map((document) => (document.folderId === id ? { ...document, folderId: null } : document));
  },
  async listDocuments(folderId: string | null, query: string): Promise<DocumentRecord[]> {
    if (isTauri) return invoke("list_documents", { folderId, query });
    await wait();
    const normalized = query.toLowerCase();
    return demoDocuments.filter((document) => {
      const inFolder = !folderId || document.folderId === folderId;
      const text = `${document.title} ${document.originalName} ${document.tags} ${document.notes}`.toLowerCase();
      return inFolder && (!normalized || text.includes(normalized));
    });
  },
  async createDocument(input: DocumentInput): Promise<DocumentRecord> {
    if (isTauri) return invoke("create_document", { input });
    await wait();
    const pathParts = input.sourcePath.split(/[\\/]/);
    const originalName = pathParts[pathParts.length - 1] || "documento.pdf";
    const document: DocumentRecord = {
      id: crypto.randomUUID(),
      folderId: input.folderId,
      title: input.title || originalName.replace(/\.[^.]+$/, ""),
      originalName,
      storedPath: input.sourcePath,
      mimeType: originalName.toLowerCase().endsWith(".pdf") ? "application/pdf" : "application/octet-stream",
      sizeBytes: 0,
      tags: input.tags || "",
      notes: input.notes || "",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    demoDocuments.unshift(document);
    return document;
  },
  async updateDocument(document: Pick<DocumentRecord, "id" | "folderId" | "title" | "tags" | "notes">): Promise<void> {
    if (isTauri) return invoke("update_document", { input: document });
    await wait();
    const index = demoDocuments.findIndex((item) => item.id === document.id);
    if (index >= 0) demoDocuments[index] = { ...demoDocuments[index], ...document, updatedAt: new Date().toISOString() };
  },
  async deleteDocument(id: string): Promise<void> {
    if (isTauri) return invoke("delete_document", { id });
    await wait();
    demoDocuments = demoDocuments.filter((document) => document.id !== id);
  },
  async exportZip(targetPath: string, documentIds: string[]): Promise<string> {
    if (isTauri) return invoke("export_zip", { targetPath, documentIds });
    await wait();
    return targetPath;
  },
  async getSettings(): Promise<Settings> {
    if (isTauri) return invoke("get_settings");
    await wait();
    return demoSettings;
  },
  async saveSettings(settings: Settings): Promise<void> {
    if (isTauri) return invoke("save_settings", { settings });
    await wait();
    demoSettings = settings;
  },
  async openPreviewWindow(document: DocumentRecord): Promise<void> {
    if (isTauri) return invoke("open_preview_window", { document });
    window.open(`/preview?id=${document.id}`, "_blank", "width=920,height=720");
  },
  fileUrl(path: string): string {
    if (!path) return "";
    return isTauri ? convertFileSrc(path) : path;
  }
};
