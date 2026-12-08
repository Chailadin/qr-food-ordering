const mysql = require('mysql2/promise');
const fs = require('fs');

(async () => {
  const conn = await mysql.createConnection({
    host: 'mysql-1c1c57cb-qr-ordering-db.c.aivencloud.com',
    port: 12017,
    user: 'avnadmin',
    password: process.env.DB_PASSWORD || 'AVNS_MdaZH9dVc3NiCyCbbHb',
    database: 'defaultdb',
    ssl: { rejectUnauthorized: false }
  });

  const [tables] = await conn.query('SHOW TABLES');
  const key = Object.keys(tables[0])[0];
  let sql = 'SET FOREIGN_KEY_CHECKS=0;\n\n';

  for (const row of tables) {
    const tableName = row[key];
    const [[createRow]] = await conn.query(`SHOW CREATE TABLE \`${tableName}\``);
    sql += `DROP TABLE IF EXISTS \`${tableName}\`;\n${createRow['Create Table']};\n\n`;

    const [rows] = await conn.query(`SELECT * FROM \`${tableName}\``);
    if (rows.length > 0) {
      const cols = Object.keys(rows[0]).map(c => `\`${c}\``).join(', ');
      const values = rows.map(r =>
        '(' + Object.values(r).map(v =>
          v === null ? 'NULL' :
          v instanceof Date ? `'${v.toISOString().slice(0, 19).replace('T', ' ')}'` :
          typeof v === 'number' ? v :
          `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
        ).join(', ') + ')'
      ).join(',\n');
      sql += `INSERT INTO \`${tableName}\` (${cols}) VALUES\n${values};\n\n`;
    }
  }

  sql += 'SET FOREIGN_KEY_CHECKS=1;\n';
  fs.writeFileSync('qr_ordering_backup.sql', sql, 'utf8');
  console.log('SUCCESS: Saved to qr_ordering_backup.sql');
  await conn.end();
})();