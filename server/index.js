const { createDatabase } = require('./db');
const { seedDatabase } = require('./seed');
const { createApp } = require('./app');

const PORT = Number(process.env.PORT || 4000);
const db = createDatabase();
const wasSeeded = seedDatabase(db);
const app = createApp(db);

app.listen(PORT, () => {
  console.log(`BioPay HRMS Server running at http://localhost:${PORT}`);
  if (wasSeeded) {
    console.log('Initialized SQLite database with India 2026 Labour Codes preset & sample data.');
  }
});
