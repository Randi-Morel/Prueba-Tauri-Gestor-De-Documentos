use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{
  fs::{self, File},
  io::{Read, Write},
  path::{Path, PathBuf},
  sync::Mutex,
};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use uuid::Uuid;
use zip::{write::SimpleFileOptions, ZipWriter};

struct AppState {
  db_path: PathBuf,
  storage_dir: PathBuf,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Folder {
  id: String,
  name: String,
  parent_id: Option<String>,
  color: String,
  created_at: String,
  updated_at: String,
  document_count: i64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Document {
  id: String,
  folder_id: Option<String>,
  title: String,
  original_name: String,
  stored_path: String,
  mime_type: String,
  size_bytes: i64,
  tags: String,
  notes: String,
  created_at: String,
  updated_at: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Settings {
  theme: String,
  accent: String,
  default_export_dir: Option<String>,
  compact_mode: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FolderInput {
  name: String,
  parent_id: Option<String>,
  color: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DocumentInput {
  source_path: String,
  folder_id: Option<String>,
  title: Option<String>,
  tags: Option<String>,
  notes: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DocumentUpdate {
  id: String,
  folder_id: Option<String>,
  title: String,
  tags: String,
  notes: String,
}

fn now() -> String {
  Utc::now().to_rfc3339()
}

fn connect(state: &Mutex<AppState>) -> Result<Connection, String> {
  let state = state.lock().map_err(|_| "No se pudo bloquear el estado".to_string())?;
  Connection::open(&state.db_path).map_err(|error| error.to_string())
}

fn ensure_schema(connection: &Connection) -> Result<(), String> {
  connection
    .execute_batch(
      "
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS folders (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        parent_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
        color TEXT NOT NULL DEFAULT '#2563eb',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        original_name TEXT NOT NULL,
        stored_path TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        tags TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS documents_fts USING fts5(
        title,
        original_name,
        tags,
        notes,
        content='documents',
        content_rowid='rowid'
      );

      CREATE TRIGGER IF NOT EXISTS documents_ai AFTER INSERT ON documents BEGIN
        INSERT INTO documents_fts(rowid, title, original_name, tags, notes)
        VALUES (new.rowid, new.title, new.original_name, new.tags, new.notes);
      END;

      CREATE TRIGGER IF NOT EXISTS documents_ad AFTER DELETE ON documents BEGIN
        INSERT INTO documents_fts(documents_fts, rowid, title, original_name, tags, notes)
        VALUES('delete', old.rowid, old.title, old.original_name, old.tags, old.notes);
      END;

      CREATE TRIGGER IF NOT EXISTS documents_au AFTER UPDATE ON documents BEGIN
        INSERT INTO documents_fts(documents_fts, rowid, title, original_name, tags, notes)
        VALUES('delete', old.rowid, old.title, old.original_name, old.tags, old.notes);
        INSERT INTO documents_fts(rowid, title, original_name, tags, notes)
        VALUES (new.rowid, new.title, new.original_name, new.tags, new.notes);
      END;

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      ",
    )
    .map_err(|error| error.to_string())
}

fn guess_mime(path: &Path) -> String {
  match path.extension().and_then(|extension| extension.to_str()).unwrap_or("").to_lowercase().as_str() {
    "pdf" => "application/pdf",
    "doc" => "application/msword",
    "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "xls" => "application/vnd.ms-excel",
    "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "png" => "image/png",
    "jpg" | "jpeg" => "image/jpeg",
    "txt" => "text/plain",
    _ => "application/octet-stream",
  }
  .to_string()
}

fn storage_dir(app: &AppHandle) -> Result<PathBuf, String> {
  let dir = app
    .path()
    .app_data_dir()
    .map_err(|error| error.to_string())?
    .join("documents");
  fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
  Ok(dir)
}

#[tauri::command]
fn list_folders(state: tauri::State<Mutex<AppState>>) -> Result<Vec<Folder>, String> {
  let connection = connect(&state)?;
  let mut statement = connection
    .prepare(
      "
      SELECT f.id, f.name, f.parent_id, f.color, f.created_at, f.updated_at, COUNT(d.id) as document_count
      FROM folders f
      LEFT JOIN documents d ON d.folder_id = f.id
      GROUP BY f.id
      ORDER BY f.updated_at DESC
      ",
    )
    .map_err(|error| error.to_string())?;

  let rows = statement
    .query_map([], |row| {
      Ok(Folder {
        id: row.get(0)?,
        name: row.get(1)?,
        parent_id: row.get(2)?,
        color: row.get(3)?,
        created_at: row.get(4)?,
        updated_at: row.get(5)?,
        document_count: row.get(6)?,
      })
    })
    .map_err(|error| error.to_string())?;

  rows.collect::<Result<Vec<_>, _>>().map_err(|error| error.to_string())
}

#[tauri::command]
fn create_folder(input: FolderInput, state: tauri::State<Mutex<AppState>>) -> Result<Folder, String> {
  if input.name.trim().is_empty() {
    return Err("El nombre de la carpeta es obligatorio".to_string());
  }

  let connection = connect(&state)?;
  let id = Uuid::new_v4().to_string();
  let date = now();
  connection
    .execute(
      "INSERT INTO folders (id, name, parent_id, color, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
      params![id, input.name.trim(), input.parent_id, input.color, date, date],
    )
    .map_err(|error| error.to_string())?;

  Ok(Folder {
    id,
    name: input.name.trim().to_string(),
    parent_id: input.parent_id,
    color: input.color,
    created_at: date.clone(),
    updated_at: date,
    document_count: 0,
  })
}

#[tauri::command]
fn update_folder(id: String, input: FolderInput, state: tauri::State<Mutex<AppState>>) -> Result<(), String> {
  let connection = connect(&state)?;
  connection
    .execute(
      "UPDATE folders SET name = ?1, parent_id = ?2, color = ?3, updated_at = ?4 WHERE id = ?5",
      params![input.name.trim(), input.parent_id, input.color, now(), id],
    )
    .map_err(|error| error.to_string())?;
  Ok(())
}

#[tauri::command]
fn delete_folder(id: String, state: tauri::State<Mutex<AppState>>) -> Result<(), String> {
  let connection = connect(&state)?;
  connection
    .execute("DELETE FROM folders WHERE id = ?1", params![id])
    .map_err(|error| error.to_string())?;
  Ok(())
}

#[tauri::command]
fn list_documents(
  folder_id: Option<String>,
  query: Option<String>,
  state: tauri::State<Mutex<AppState>>,
) -> Result<Vec<Document>, String> {
  let connection = connect(&state)?;
  let search = query.unwrap_or_default();
  let trimmed = search.trim();

  let sql = if trimmed.is_empty() {
    "
    SELECT id, folder_id, title, original_name, stored_path, mime_type, size_bytes, tags, notes, created_at, updated_at
    FROM documents
    WHERE (?1 IS NULL OR folder_id = ?1)
    ORDER BY updated_at DESC
    "
  } else {
    "
    SELECT d.id, d.folder_id, d.title, d.original_name, d.stored_path, d.mime_type, d.size_bytes, d.tags, d.notes, d.created_at, d.updated_at
    FROM documents d
    JOIN documents_fts fts ON d.rowid = fts.rowid
    WHERE documents_fts MATCH ?2 AND (?1 IS NULL OR d.folder_id = ?1)
    ORDER BY rank
    "
  };

  let mut statement = connection.prepare(sql).map_err(|error| error.to_string())?;

  let map_document = |row: &rusqlite::Row<'_>| {
    Ok(Document {
      id: row.get(0)?,
      folder_id: row.get(1)?,
      title: row.get(2)?,
      original_name: row.get(3)?,
      stored_path: row.get(4)?,
      mime_type: row.get(5)?,
      size_bytes: row.get(6)?,
      tags: row.get(7)?,
      notes: row.get(8)?,
      created_at: row.get(9)?,
      updated_at: row.get(10)?,
    })
  };

  if trimmed.is_empty() {
    let rows = statement
      .query_map(params![folder_id], map_document)
      .map_err(|error| error.to_string())?;

    return rows.collect::<Result<Vec<_>, _>>().map_err(|error| error.to_string());
  }

  let fts_query = format!("{}*", trimmed.replace('"', ""));
  let rows = statement
    .query_map(params![folder_id, fts_query], map_document)
    .map_err(|error| error.to_string())?;

  rows.collect::<Result<Vec<_>, _>>().map_err(|error| error.to_string())
}

#[tauri::command]
fn create_document(input: DocumentInput, state: tauri::State<Mutex<AppState>>) -> Result<Document, String> {
  let source = PathBuf::from(&input.source_path);
  if !source.exists() {
    return Err("El archivo seleccionado no existe".to_string());
  }

  let metadata = fs::metadata(&source).map_err(|error| error.to_string())?;
  let original_name = source
    .file_name()
    .and_then(|value| value.to_str())
    .ok_or_else(|| "Nombre de archivo invalido".to_string())?
    .to_string();
  let extension = source.extension().and_then(|value| value.to_str()).unwrap_or("");
  let id = Uuid::new_v4().to_string();
  let stored_name = if extension.is_empty() {
    id.clone()
  } else {
    format!("{id}.{extension}")
  };

  let storage = state.lock().map_err(|_| "No se pudo bloquear el estado".to_string())?.storage_dir.clone();
  fs::create_dir_all(&storage).map_err(|error| error.to_string())?;
  let destination = storage.join(stored_name);
  fs::copy(&source, &destination).map_err(|error| error.to_string())?;

  let title = input.title.unwrap_or_else(|| {
    source
      .file_stem()
      .and_then(|value| value.to_str())
      .unwrap_or(&original_name)
      .to_string()
  });
  let tags = input.tags.unwrap_or_default();
  let notes = input.notes.unwrap_or_default();
  let date = now();
  let mime_type = guess_mime(&source);

  let connection = connect(&state)?;
  connection
    .execute(
      "
      INSERT INTO documents
      (id, folder_id, title, original_name, stored_path, mime_type, size_bytes, tags, notes, created_at, updated_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
      ",
      params![
        id,
        input.folder_id,
        title,
        original_name,
        destination.to_string_lossy().to_string(),
        mime_type,
        metadata.len() as i64,
        tags,
        notes,
        date,
        date
      ],
    )
    .map_err(|error| error.to_string())?;

  Ok(Document {
    id,
    folder_id: input.folder_id,
    title,
    original_name,
    stored_path: destination.to_string_lossy().to_string(),
    mime_type,
    size_bytes: metadata.len() as i64,
    tags,
    notes,
    created_at: date.clone(),
    updated_at: date,
  })
}

#[tauri::command]
fn update_document(input: DocumentUpdate, state: tauri::State<Mutex<AppState>>) -> Result<(), String> {
  let connection = connect(&state)?;
  connection
    .execute(
      "UPDATE documents SET folder_id = ?1, title = ?2, tags = ?3, notes = ?4, updated_at = ?5 WHERE id = ?6",
      params![input.folder_id, input.title.trim(), input.tags, input.notes, now(), input.id],
    )
    .map_err(|error| error.to_string())?;
  Ok(())
}

#[tauri::command]
fn delete_document(id: String, state: tauri::State<Mutex<AppState>>) -> Result<(), String> {
  let connection = connect(&state)?;
  let stored_path: Option<String> = connection
    .query_row("SELECT stored_path FROM documents WHERE id = ?1", params![id], |row| row.get(0))
    .optional()
    .map_err(|error| error.to_string())?;

  connection
    .execute("DELETE FROM documents WHERE id = ?1", params![id])
    .map_err(|error| error.to_string())?;

  if let Some(path) = stored_path {
    let _ = fs::remove_file(path);
  }

  Ok(())
}

#[tauri::command]
fn export_zip(target_path: String, document_ids: Vec<String>, state: tauri::State<Mutex<AppState>>) -> Result<String, String> {
  let connection = connect(&state)?;
  let mut documents = Vec::new();

  if document_ids.is_empty() {
    let mut statement = connection
      .prepare("SELECT title, original_name, stored_path FROM documents ORDER BY title")
      .map_err(|error| error.to_string())?;
    let rows = statement
      .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?)))
      .map_err(|error| error.to_string())?;
    for row in rows {
      documents.push(row.map_err(|error| error.to_string())?);
    }
  } else {
    for id in document_ids {
      let row = connection
        .query_row(
          "SELECT title, original_name, stored_path FROM documents WHERE id = ?1",
          params![id],
          |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?)),
        )
        .optional()
        .map_err(|error| error.to_string())?;
      if let Some(document) = row {
        documents.push(document);
      }
    }
  }

  let target = PathBuf::from(target_path);
  if let Some(parent) = target.parent() {
    fs::create_dir_all(parent).map_err(|error| error.to_string())?;
  }
  let file = File::create(&target).map_err(|error| error.to_string())?;
  let mut zip = ZipWriter::new(file);
  let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);

  for (index, (title, original_name, stored_path)) in documents.iter().enumerate() {
    let mut source = File::open(stored_path).map_err(|error| error.to_string())?;
    let safe_title = title.replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|'], "-");
    let entry_name = format!("{:03}-{}-{}", index + 1, safe_title, original_name);
    zip.start_file(entry_name, options).map_err(|error| error.to_string())?;
    let mut buffer = Vec::new();
    source.read_to_end(&mut buffer).map_err(|error| error.to_string())?;
    zip.write_all(&buffer).map_err(|error| error.to_string())?;
  }

  zip.finish().map_err(|error| error.to_string())?;
  Ok(target.to_string_lossy().to_string())
}

#[tauri::command]
fn get_settings(state: tauri::State<Mutex<AppState>>) -> Result<Settings, String> {
  let connection = connect(&state)?;
  let value: Option<String> = connection
    .query_row("SELECT value FROM settings WHERE key = 'app'", [], |row| row.get(0))
    .optional()
    .map_err(|error| error.to_string())?;

  Ok(value
    .and_then(|json| serde_json::from_str(&json).ok())
    .unwrap_or(Settings {
      theme: "system".to_string(),
      accent: "#2563eb".to_string(),
      default_export_dir: None,
      compact_mode: false,
    }))
}

#[tauri::command]
fn save_settings(settings: Settings, state: tauri::State<Mutex<AppState>>) -> Result<(), String> {
  let connection = connect(&state)?;
  let value = serde_json::to_string(&settings).map_err(|error| error.to_string())?;
  connection
    .execute(
      "INSERT INTO settings (key, value) VALUES ('app', ?1) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      params![value],
    )
    .map_err(|error| error.to_string())?;
  Ok(())
}

#[tauri::command]
fn open_preview_window(document: Document, app: AppHandle) -> Result<(), String> {
  let label = format!("preview-{}", document.id);
  if let Some(window) = app.get_webview_window(&label) {
    window.set_focus().map_err(|error| error.to_string())?;
    return Ok(());
  }

  WebviewWindowBuilder::new(
    &app,
    label,
    WebviewUrl::App(format!("/preview?id={}", document.id).into()),
  )
  .title(format!("Vista previa - {}", document.title))
  .inner_size(920.0, 720.0)
  .min_inner_size(720.0, 520.0)
  .build()
  .map_err(|error| error.to_string())?;
  Ok(())
}

pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_fs::init())
    .plugin(tauri_plugin_opener::init())
    .setup(|app| {
      let data_dir = app.path().app_data_dir()?;
      fs::create_dir_all(&data_dir)?;
      let db_path = data_dir.join("gestor.sqlite");
      let storage_dir = storage_dir(app.handle())
        .map_err(|error| std::io::Error::new(std::io::ErrorKind::Other, error))?;
      let connection = Connection::open(&db_path)?;
      ensure_schema(&connection)
        .map_err(|error| std::io::Error::new(std::io::ErrorKind::Other, error))?;
      app.manage(Mutex::new(AppState { db_path, storage_dir }));
      Ok(())
    })
    .invoke_handler(tauri::generate_handler![
      list_folders,
      create_folder,
      update_folder,
      delete_folder,
      list_documents,
      create_document,
      update_document,
      delete_document,
      export_zip,
      get_settings,
      save_settings,
      open_preview_window
    ])
    .run(tauri::generate_context!())
    .expect("error al ejecutar la aplicacion Tauri");
}
