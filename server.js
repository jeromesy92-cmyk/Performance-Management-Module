const express = require('express');
const session = require('express-session');
const cors    = require('cors');
const path    = require('path');
require('dotenv').config();

const app = express();

// Middleware
app.use(cors());
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true, limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use(session({
  secret           : process.env.SESSION_SECRET || 'lifebank-dev-secret',
  resave           : false,
  saveUninitialized: false,
  cookie           : { secure: false, maxAge: 24 * 60 * 60 * 1000 }
}));

// Routes
const authRoutes          = require('./src/routes/auth');
const journalRoutes       = require('./src/routes/journal');
const userRoutes          = require('./src/routes/users');
const infraRoutes         = require('./src/routes/infractions');
const auditRoutes         = require('./src/routes/audit');
const adminRoutes         = require('./src/routes/admin');
const settingsRoutes      = require('./src/routes/settings');
const notificationsRoutes = require('./src/routes/notifications');

app.use('/api/auth',          authRoutes);
app.use('/api/journal',       journalRoutes);
app.use('/api/users',         userRoutes);
app.use('/api/infractions',   infraRoutes);
app.use('/api/audit',         auditRoutes);
app.use('/api/dashboard',     adminRoutes);         // → /data, /staff, /monitoring
app.use('/api/reports',       adminRoutes);         // → /admin, /user
app.use('/api/admin',         adminRoutes);         // → /sync
app.use('/api/settings',      settingsRoutes);      // → GET /, POST /
app.use('/api/notifications', notificationsRoutes); // → GET /, POST /read, DELETE /, POST /push

// Catch unmatched /api/* — return JSON so the frontend never gets
// "Unexpected token '<'" from an HTML 404 page again
app.use('/api', (req, res) => {
  res.status(404).json({ success: false, message: `No route: ${req.method} ${req.path}` });
});

// SPA fallback — serves index.html for all other unmatched routes
app.use((req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`✅ LifeBank System running at http://localhost:${PORT}`);
});
