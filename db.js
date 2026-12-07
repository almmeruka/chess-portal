const { DatabaseSync } = require ('node:sqlite');
const path = require ('path');

const db = new DatabaseSync(path.join(__dirname, 'chesshub.db'));

db.exec(`
    PRAGMA journal_mode= WAL;

    CREATE TABLE IF NOT EXISTS users(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
    

    CREATE TABLE IF NOT EXISTS saved_items(
        id INTEGER PRIMARY KEY AUTOINCREMENT ,
        user_id INTEGER NOT NULL,
        chess_username TEXT NOT NULL,
        note TEXT NOT NULL,
        created_at DATETIME CURRENT_TIMESTAMP ,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
`);
    module.exports = db;