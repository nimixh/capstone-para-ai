import * as SQLite from 'expo-sqlite'

const DATABASE_VERSION = 4
const DATABASE_NAME = 'capstone-health.db'

let instance: SQLite.SQLiteDatabase | null = null

export async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!instance) {
    instance = await SQLite.openDatabaseAsync(DATABASE_NAME)
    await migrate(instance)
  }
  return instance
}

async function migrate(db: SQLite.SQLiteDatabase): Promise<void> {
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version')
  const current = row?.user_version ?? 0
  if (current >= DATABASE_VERSION) return
  if (current === 0) {
    await db.execAsync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS activities (
        id TEXT PRIMARY KEY NOT NULL,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        duration_s INTEGER NOT NULL,
        distance_m REAL,
        calories INTEGER NOT NULL DEFAULT 0,
        points INTEGER NOT NULL DEFAULT 0,
        note TEXT,
        route_json TEXT,
        source TEXT NOT NULL,
        meta_json TEXT,
        external_id TEXT,
        duplicate_of TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_activities_started ON activities (started_at);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_activities_source_external ON activities (source, external_id) WHERE external_id IS NOT NULL;

      CREATE TABLE IF NOT EXISTS metric_samples (
        id TEXT PRIMARY KEY NOT NULL,
        type TEXT NOT NULL,
        value REAL NOT NULL,
        unit TEXT NOT NULL,
        recorded_at INTEGER NOT NULL,
        source TEXT NOT NULL,
        external_id TEXT,
        meta_json TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_samples_type_time ON metric_samples (type, recorded_at);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_samples_source_external ON metric_samples (source, external_id) WHERE external_id IS NOT NULL;

      CREATE TABLE IF NOT EXISTS nutrition_entries (
        id TEXT PRIMARY KEY NOT NULL,
        occurred_at INTEGER NOT NULL,
        name TEXT NOT NULL,
        restaurant TEXT,
        platform TEXT,
        calories INTEGER NOT NULL,
        protein_g REAL NOT NULL DEFAULT 0,
        carbs_g REAL NOT NULL DEFAULT 0,
        fat_g REAL NOT NULL DEFAULT 0,
        confidence REAL NOT NULL DEFAULT 1,
        source TEXT NOT NULL,
        items_json TEXT,
        external_id TEXT,
        meta_json TEXT,
        status TEXT NOT NULL DEFAULT 'confirmed'
      );
      CREATE INDEX IF NOT EXISTS idx_nutrition_time ON nutrition_entries (occurred_at);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_nutrition_source_external ON nutrition_entries (source, external_id) WHERE external_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_nutrition_status ON nutrition_entries (status);

      CREATE TABLE IF NOT EXISTS insights (
        id TEXT PRIMARY KEY NOT NULL,
        created_at INTEGER NOT NULL,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        dismissed INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS sync_state (
        source TEXT PRIMARY KEY NOT NULL,
        cursor TEXT,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS user_goals (
        key TEXT PRIMARY KEY NOT NULL,
        value REAL NOT NULL
      );
      INSERT OR IGNORE INTO user_goals (key, value) VALUES ('move_kcal', 550);
      INSERT OR IGNORE INTO user_goals (key, value) VALUES ('steps', 10000);

      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY NOT NULL,
        created_at INTEGER NOT NULL,
        title TEXT
      );

      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY NOT NULL,
        conversation_id TEXT NOT NULL REFERENCES conversations(id),
        created_at INTEGER NOT NULL,
        role TEXT NOT NULL,
        parts_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_chat_messages_conversation_created ON chat_messages (conversation_id, created_at);
    `)
  }
  if (current === 1) {
    // v2: orders can contain multiple food items, stored as a JSON array on the entry.
    await db.execAsync('ALTER TABLE nutrition_entries ADD COLUMN items_json TEXT;')
    await migrateToV3(db)
    await migrateToV4(db)
  }
  if (current === 2) {
    await migrateToV3(db)
    await migrateToV4(db)
  }
  if (current === 3) {
    await migrateToV4(db)
  }
  await db.execAsync(`PRAGMA user_version = ${DATABASE_VERSION}`)
}

async function migrateToV3(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.execAsync(`
    ALTER TABLE activities ADD COLUMN external_id TEXT;
    ALTER TABLE activities ADD COLUMN duplicate_of TEXT;
    ALTER TABLE metric_samples ADD COLUMN external_id TEXT;
    ALTER TABLE metric_samples ADD COLUMN meta_json TEXT;
    ALTER TABLE nutrition_entries ADD COLUMN external_id TEXT;
    ALTER TABLE nutrition_entries ADD COLUMN meta_json TEXT;
    ALTER TABLE nutrition_entries ADD COLUMN status TEXT NOT NULL DEFAULT 'confirmed';

    CREATE UNIQUE INDEX IF NOT EXISTS idx_activities_source_external ON activities (source, external_id) WHERE external_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_samples_source_external ON metric_samples (source, external_id) WHERE external_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_nutrition_source_external ON nutrition_entries (source, external_id) WHERE external_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_nutrition_status ON nutrition_entries (status);

    CREATE TABLE IF NOT EXISTS sync_state (
      source TEXT PRIMARY KEY NOT NULL,
      cursor TEXT,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_goals (
      key TEXT PRIMARY KEY NOT NULL,
      value REAL NOT NULL
    );
    INSERT OR IGNORE INTO user_goals (key, value) VALUES ('move_kcal', 550);
    INSERT OR IGNORE INTO user_goals (key, value) VALUES ('steps', 10000);
  `)
}

async function migrateToV4(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY NOT NULL,
      created_at INTEGER NOT NULL,
      title TEXT
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY NOT NULL,
      conversation_id TEXT NOT NULL REFERENCES conversations(id),
      created_at INTEGER NOT NULL,
      role TEXT NOT NULL,
      parts_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chat_messages_conversation_created ON chat_messages (conversation_id, created_at);
  `)
}

/** Test/dev only: drop the cached connection so a fresh database can be opened. */
export async function resetDbForTests(): Promise<void> {
  if (instance) {
    await instance.closeAsync()
    instance = null
  }
}
