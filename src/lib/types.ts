export type Folder = {
  id: string;
  name: string;
  parentId: string | null;
  color: string;
  createdAt: string;
  updatedAt: string;
  documentCount: number;
};

export type DocumentRecord = {
  id: string;
  folderId: string | null;
  title: string;
  originalName: string;
  storedPath: string;
  mimeType: string;
  sizeBytes: number;
  tags: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
};

export type Settings = {
  theme: "light" | "dark" | "system";
  accent: string;
  defaultExportDir: string | null;
  compactMode: boolean;
};

export type FolderInput = {
  name: string;
  parentId: string | null;
  color: string;
};

export type DocumentInput = {
  sourcePath: string;
  folderId: string | null;
  title?: string;
  tags?: string;
  notes?: string;
};
