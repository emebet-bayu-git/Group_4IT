
import './loadEnv.js'
import mysql from 'mysql2/promise'

const ssl = process.env.DB_SSL_CA
  ? {
      ca: process.env.DB_SSL_CA,
      rejectUnauthorized: true,
    }
  : {
      rejectUnauthorized: true,
    }

export const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  ssl,
  charset: 'utf8mb4',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  namedPlaceholders: true,
})
