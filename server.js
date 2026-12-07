const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const path = require('path');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.use(
    session({
        name: 'chesshub.sid',
        secret: process.env.SESSION_SECRET || 'dev-secret-change-in-production',
        resave: false,
        saveUninitialized: false,
        cookie: {
            httpOnly: true,
            sameSite: 'lax',
            maxAge: 1000 * 60 * 60 * 24
        }
    })
);

app.use((req, res, next) => {
    res.locals.currentUser = req.session.user || null;
    next();
});

function requireAuth(req, res, next) {
    if (!req.session.user) {
        return res.redirect('/login');
    }
    next();
}

async function fetchChessPlayer(username) {
    const cleanName = encodeURIComponent(username.trim().toLowerCase());
    const headers = {
        'User-Agent': 'ChessHubCourseworkApp/1.0 (students@tsi.lv)'
    };

    const [profileRes, statsRes] = await Promise.all([
        fetch(`https://api.chess.com/pub/player/${cleanName}`, { headers }),
        fetch(`https://api.chess.com/pub/player/${cleanName}/stats`, { headers })
    ]);

    if (!profileRes.ok) {
        return null;
    }

    const profile = await profileRes.json();
    const stats = statsRes.ok ? await statsRes.json() : {};

    return {
        username: profile.username,
        name: profile.name || profile.username,
        avatar: profile.avatar || '',
        country: profile.country ? profile.country.split('/').pop() : 'N/A',
        status: profile.status || 'active',
        rapid: stats.chess_rapid?.last?.rating ?? '-',
        blitz: stats.chess_blitz?.last?.rating ?? '-',
        bullet: stats.chess_bullet?.last?.rating ?? '-'
    };
}

app.get('/', async (req, res) => {
    const query = (req.query.player || 'Hikaru').trim();
    let playerData = null;
    let errorMessage = null;

    if (query) {
        try {
            playerData = await fetchChessPlayer(query);
            if (!playerData) {
                errorMessage = `Игрок "${query}" не найден на Chess.com.`;
            }
        } catch (err) {
            errorMessage = 'Не удалось получить данные с внешнего API Chess.com';
        }
    }

    res.render('index', {
        title: playerData
            ? `${playerData.username} - Статистика и профиль | ChessHub`
            : 'ChessHub - Шахматный портал и аналитика игроков',
        metaDescription:
            'Поиск шахматистов Chess.com, просмотр рейтингов Rapid, Blitz и Bullet, а также личный дневник партий и заметок.',
        searchedQuery: query,
        playerData,
        errorMessage
    });
});

app.get('/register', (req, res) => {
    res.render('register', {
        title: 'Регистрация | ChessHub',
        metaDescription: 'Создайте аккаунт на ChessHub для сохранения игроков и шахматных заметок.',
        error: null
    });
});

app.post('/register', async (req, res) => {
    const username = (req.body.username || '').trim();
    const password = req.body.password || '';

    if (username.length < 3 || password.length < 6) {
        return res.status(400).render('register', {
            title: 'Регистрация | ChessHub',
            metaDescription: 'Создайте аккаунт на ChessHub для сохранения игроков и шахматных заметок.',
            error: 'Логин должен быть минимум 3 символа, а пароль - минимум 6 символов.'
        });
    }

    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (existing) {
        return res.status(400).render('register', {
            title: 'Регистрация | ChessHub',
            metaDescription: 'Создайте аккаунт на ChessHub для сохранения игроков и шахматных заметок.',
            error: 'Такой логин уже занят.'
        });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const result = db
        .prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)')
        .run(username, passwordHash);

    req.session.user = { id: Number(result.lastInsertRowid), username };
    res.redirect('/dashboard');
});

app.get('/login', (req, res) => {
    res.render('login', {
        title: 'Вход | ChessHub',
        metaDescription: 'Войдите в свой аккаунт ChessHub.',
        error: null
    });
});

app.post('/login', async (req, res) => {
    const username = (req.body.username || '').trim();
    const password = req.body.password || '';

    const user = db
        .prepare('SELECT id, username, password_hash FROM users WHERE username = ?')
        .get(username);

    if (!user) {
        return res.status(401).render('login', {
            title: 'Вход | ChessHub',
            metaDescription: 'Войдите в свой аккаунт ChessHub.',
            error: 'Неверный логин или пароль.'
        });
    }

    const isValid = await bcrypt.compare(password, user.password_hash);
    if (!isValid) {
        return res.status(401).render('login', {
            title: 'Вход | ChessHub',
            metaDescription: 'Войдите в свой аккаунт ChessHub.',
            error: 'Неверный логин или пароль.'
        });
    }

    req.session.user = { id: user.id, username: user.username };
    res.redirect('/dashboard');
});

app.post('/logout', (req, res) => {
    req.session.destroy(() => {
        res.clearCookie('chesshub.sid');
        res.redirect('/');
    });
});

app.get('/dashboard', requireAuth, (req, res) => {
    const items = db
        .prepare(
            'SELECT id, chess_username, note, created_at FROM saved_items WHERE user_id = ? ORDER BY id DESC'
        )
        .all(req.session.user.id);

    res.render('dashboard', {
        title: 'Личный кабинет | ChessHub',
        metaDescription: 'Ваши сохранённые шахматисты и заметки по партиям.',
        items,
        error: null
    });
});

app.post('/dashboard/save', requireAuth, (req, res) => {
    const chessUsername = (req.body.chess_username || '').trim();
    const note = (req.body.note || '').trim();

    if (!chessUsername || !note) {
        const items = db
            .prepare(
                'SELECT id, chess_username, note, created_at FROM saved_items WHERE user_id = ? ORDER BY id DESC'
            )
            .all(req.session.user.id);

        return res.status(400).render('dashboard', {
            title: 'Личный кабинет | ChessHub',
            metaDescription: 'Ваши сохранённые шахматисты и заметки по партиям.',
            items,
            error: 'Укажите ник игрока и текст заметки.'
        });
    }

    db.prepare('INSERT INTO saved_items (user_id, chess_username, note) VALUES (?, ?, ?)').run(
        req.session.user.id,
        chessUsername,
        note
    );

    res.redirect('/dashboard');
});

app.post('/dashboard/delete/:id', requireAuth, (req, res) => {
    const itemId = Number(req.params.id);
    db.prepare('DELETE FROM saved_items WHERE id = ? AND user_id = ?').run(
        itemId,
        req.session.user.id
    );
    res.redirect('/dashboard');
});

app.get('/robots.txt', (req, res) => {
    res.type('text/plain').send('User-agent: *\nAllow: /\nSitemap: http://localhost:3000/sitemap.xml\n');
});

app.get('/sitemap.xml', (req, res) => {
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>http://localhost:3000/</loc></url>
  <url><loc>http://localhost:3000/login</loc></url>
  <url><loc>http://localhost:3000/register</loc></url>
</urlset>`);
});

app.listen(PORT, () => {
    console.log(`ChessHub сервер запущен: http://localhost:${PORT}`);
});