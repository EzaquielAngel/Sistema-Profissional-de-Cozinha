try { require('dotenv').config(); } catch {}

const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const db = require('./db');

let nodemailer = null;
try { nodemailer = require('nodemailer'); } catch {}

const app = express();
const PORT = process.env.PORT || 3000;
const AUTH_SECRET = process.env.AUTH_SECRET || crypto.createHash('sha256').update('kurogane_kitchen_secret_2026').digest('hex');

// Configuração do transportador SMTP (se configurado)
function criarTransporterEmail() {
  if (!nodemailer || !process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
    return null;
  }
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 465),
    secure: String(process.env.SMTP_SECURE || 'true') === 'true',
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS
    }
  });
}

async function enviarEmailSeguranca({ para, assunto, html, texto }) {
  const transporter = criarTransporterEmail();
  if (!transporter) {
    console.log('\n📧 [MODO LOCAL - SMTP NÃO CONFIGURADO]');
    console.log(`Para: ${para}`);
    console.log(`Assunto: ${assunto}`);
    console.log(`Mensagem: ${texto}\n`);
    return { enviadoReal: false };
  }

  try {
    await transporter.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to: para,
      subject: assunto,
      text: texto,
      html
    });
    return { enviadoReal: true };
  } catch (err) {
    console.error('Erro ao enviar e-mail SMTP:', err.message);
    return { enviadoReal: false, erro: err.message };
  }
}

// Headers de segurança e limite de payload
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});

app.use(cors());
app.use(express.json({ limit: '10kb' }));

// Rate-limit contra brute-force
const tentativasAuth = new Map();
const JANELA_MS = 15 * 60 * 1000;
const MAX_TENTATIVAS = 10;

function verificarRateLimitAuth(req, res, next) {
  const chave = `${req.ip || 'local'}:${String(req.body?.email || '').toLowerCase().trim()}`;
  const agora = Date.now();
  const registro = tentativasAuth.get(chave);

  if (registro && agora - registro.inicio < JANELA_MS && registro.contagem >= MAX_TENTATIVAS) {
    const esperaSeg = Math.ceil((JANELA_MS - (agora - registro.inicio)) / 1000);
    return res.status(429).json({
      erro: `Muitas tentativas de acesso. Aguarde ${esperaSeg}s para tentar novamente.`
    });
  }
  next();
}

function registrarFalhaAuth(req) {
  const chave = `${req.ip || 'local'}:${String(req.body?.email || '').toLowerCase().trim()}`;
  const agora = Date.now();
  const atual = tentativasAuth.get(chave);
  if (!atual || agora - atual.inicio >= JANELA_MS) {
    tentativasAuth.set(chave, { inicio: agora, contagem: 1 });
  } else {
    atual.contagem += 1;
  }
}

function limparFalhaAuth(req) {
  const chave = `${req.ip || 'local'}:${String(req.body?.email || '').toLowerCase().trim()}`;
  tentativasAuth.delete(chave);
}

// Criptografia de senhas, códigos e tokens
function hashSenha(senha) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivado = crypto.scryptSync(senha, salt, 64).toString('hex');
  return `${salt}:${derivado}`;
}

function verificarSenha(senha, armazenado) {
  const partes = String(armazenado || '').split(':');
  if (partes.length !== 2) return false;
  const [salt, hashOriginal] = partes;
  const bufOriginal = Buffer.from(hashOriginal, 'hex');
  const bufTentativa = crypto.scryptSync(senha, salt, 64);
  if (bufOriginal.length !== bufTentativa.length) return false;
  return crypto.timingSafeEqual(bufOriginal, bufTentativa);
}

function gerarToken(usuario) {
  const payload = Buffer.from(JSON.stringify({
    uid: usuario.id,
    nome: usuario.nome,
    email: usuario.email,
    exp: Date.now() + 1000 * 60 * 60 * 24 * 7
  })).toString('base64url');

  const assinatura = crypto
    .createHmac('sha256', AUTH_SECRET)
    .update(payload)
    .digest('base64url');

  return `${payload}.${assinatura}`;
}

function autenticar(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    return res.status(401).json({ erro: 'Sessão não autenticada. Faça login para continuar.' });
  }

  const partes = token.split('.');
  if (partes.length !== 2) {
    return res.status(401).json({ erro: 'Token inválido.' });
  }

  const [payload, assinatura] = partes;
  const assinaturaEsperada = crypto
    .createHmac('sha256', AUTH_SECRET)
    .update(payload)
    .digest('base64url');

  const bufAssinatura = Buffer.from(assinatura);
  const bufEsperada = Buffer.from(assinaturaEsperada);
  if (bufAssinatura.length !== bufEsperada.length || !crypto.timingSafeEqual(bufAssinatura, bufEsperada)) {
    return res.status(401).json({ erro: 'Assinatura de sessão inválida.' });
  }

  try {
    const dados = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!dados.uid || !dados.exp || Date.now() > dados.exp) {
      return res.status(401).json({ erro: 'Sessão expirada. Faça login novamente.' });
    }
    req.usuario = { id: Number(dados.uid), nome: dados.nome, email: dados.email };
    next();
  } catch {
    return res.status(401).json({ erro: 'Sessão corrompida.' });
  }
}

function emailValido(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

// ==================== STATUS & AUTH ====================
app.get('/api/status', (req, res) => {
  db.query('SELECT 1 AS ok', (err) => {
    if (err) return res.status(500).json({ online: false, erro: err.message });
    res.json({
      online: true,
      smtpAtivo: Boolean(criarTransporterEmail())
    });
  });
});

app.post('/api/auth/registrar', verificarRateLimitAuth, (req, res) => {
  const nome = String(req.body?.nome || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const senha = String(req.body?.senha || '');

  if (nome.length < 2 || nome.length > 120) {
    return res.status(400).json({ erro: 'Informe um nome válido (mínimo 2 caracteres).' });
  }
  if (!emailValido(email)) {
    return res.status(400).json({ erro: 'Informe um e-mail válido.' });
  }
  if (senha.length < 8 || senha.length > 128) {
    return res.status(400).json({ erro: 'A senha deve ter entre 8 e 128 caracteres.' });
  }

  db.query('SELECT id FROM usuarios WHERE email = ? LIMIT 1', [email], (err, existentes) => {
    if (err) return res.status(500).json({ erro: err.message });
    if (existentes.length > 0) {
      return res.status(409).json({ erro: 'Este e-mail já está cadastrado.' });
    }

    const senhaHash = hashSenha(senha);
    db.query(
      'INSERT INTO usuarios (nome, email, senha_hash) VALUES (?, ?, ?)',
      [nome, email, senhaHash],
      async (insertErr, result) => {
        if (insertErr) return res.status(500).json({ erro: insertErr.message });
        limparFalhaAuth(req);
        const usuario = { id: result.insertId, nome, email };
        const token = gerarToken(usuario);

        const envio = await enviarEmailSeguranca({
          para: email,
          assunto: 'Kurogane Kitchen • Confirmação de Cadastro',
          texto: `Olá, ${nome}! Sua conta no sistema Kurogane Kitchen foi criada com sucesso para o e-mail ${email}.`,
          html: `
            <div style="font-family:sans-serif;background:#0E0E12;color:#F4F4F5;padding:24px;border-radius:12px;border:1px solid #27272A;">
              <h2 style="color:#E11D48;margin:0 0 8px;">KUROGANE KITCHEN • 極上</h2>
              <p>Olá, <strong>${nome}</strong>!</p>
              <p>Sua conta foi criada e protegida com sucesso. Seus estoques, pratos e receitas agora ficam isolados na sua operação.</p>
              <p style="font-size:12px;color:#A1A1AA;">E-mail cadastrado: ${email}</p>
            </div>
          `
        });

        res.status(201).json({
          mensagem: envio.enviadoReal
            ? 'Conta criada e e-mail de confirmação enviado!'
            : 'Conta criada com sucesso! (Configure o SMTP no .env para envio real de e-mail)',
          token,
          usuario
        });
      }
    );
  });
});

app.post('/api/auth/login', verificarRateLimitAuth, (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const senha = String(req.body?.senha || '');

  if (!emailValido(email) || !senha) {
    return res.status(400).json({ erro: 'Preencha e-mail e senha.' });
  }

  db.query('SELECT id, nome, email, senha_hash FROM usuarios WHERE email = ? LIMIT 1', [email], (err, rows) => {
    if (err) return res.status(500).json({ erro: err.message });
    if (rows.length === 0 || !verificarSenha(senha, rows[0].senha_hash)) {
      registrarFalhaAuth(req);
      return res.status(401).json({ erro: 'E-mail ou senha inválidos.' });
    }

    limparFalhaAuth(req);
    const usuario = { id: rows[0].id, nome: rows[0].nome, email: rows[0].email };
    const token = gerarToken(usuario);
    res.json({ mensagem: 'Sessão iniciada!', token, usuario });
  });
});

// Solicitar código de recuperação de senha
app.post('/api/auth/esqueci-senha', verificarRateLimitAuth, (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!emailValido(email)) {
    return res.status(400).json({ erro: 'Informe um e-mail válido.' });
  }

  db.query('SELECT id, nome, email FROM usuarios WHERE email = ? LIMIT 1', [email], (err, rows) => {
    if (err) return res.status(500).json({ erro: err.message });

    // Resposta genérica para evitar enumeração de contas
    if (rows.length === 0) {
      registrarFalhaAuth(req);
      return res.json({
        mensagem: 'Se o e-mail estiver cadastrado, enviaremos um código de verificação de 6 dígitos.'
      });
    }

    const usuario = rows[0];
    const codigo = String(crypto.randomInt(100000, 1000000));
    const codigoHash = hashSenha(codigo);
    const expiraEm = Date.now() + 15 * 60 * 1000; // 15 minutos

    db.query(
      'UPDATE usuarios SET reset_codigo_hash = ?, reset_expira_em = ?, reset_tentativas = 0 WHERE id = ?',
      [codigoHash, expiraEm, usuario.id],
      async (updErr) => {
        if (updErr) return res.status(500).json({ erro: updErr.message });

        const envio = await enviarEmailSeguranca({
          para: usuario.email,
          assunto: 'Kurogane Kitchen • Código de Recuperação de Senha',
          texto: `Olá, ${usuario.nome}. Seu código para redefinir a senha é: ${codigo}. Ele expira em 15 minutos.`,
          html: `
            <div style="font-family:sans-serif;background:#0E0E12;color:#F4F4F5;padding:24px;border-radius:12px;border:1px solid #27272A;">
              <h2 style="color:#E11D48;margin:0 0 8px;">KUROGANE KITCHEN • Recuperação</h2>
              <p>Olá, <strong>${usuario.nome}</strong>.</p>
              <p>Use o código abaixo para redefinir sua senha (válido por 15 minutos):</p>
              <div style="font-size:28px;font-weight:bold;letter-spacing:6px;color:#FACC15;background:#070709;padding:12px 18px;border-radius:8px;display:inline-block;">
                ${codigo}
              </div>
              <p style="font-size:12px;color:#A1A1AA;margin-top:16px;">Se você não solicitou esta alteração, ignore este e-mail.</p>
            </div>
          `
        });

        res.json({
          mensagem: envio.enviadoReal
            ? 'Código de 6 dígitos enviado para o seu e-mail!'
            : 'SMTP não configurado: veja o código gerado no terminal do servidor Node.js.',
          codigoLocal: envio.enviadoReal ? undefined : codigo
        });
      }
    );
  });
});

// Confirmar código e redefinir senha
app.post('/api/auth/redefinir-senha', verificarRateLimitAuth, (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const codigo = String(req.body?.codigo || '').trim();
  const novaSenha = String(req.body?.novaSenha || '');

  if (!emailValido(email) || !/^\d{6}$/.test(codigo)) {
    return res.status(400).json({ erro: 'Informe o e-mail e o código de 6 dígitos.' });
  }
  if (novaSenha.length < 8 || novaSenha.length > 128) {
    return res.status(400).json({ erro: 'A nova senha deve ter entre 8 e 128 caracteres.' });
  }

  db.query(
    'SELECT id, nome, email, reset_codigo_hash, reset_expira_em, reset_tentativas FROM usuarios WHERE email = ? LIMIT 1',
    [email],
    (err, rows) => {
      if (err) return res.status(500).json({ erro: err.message });
      if (rows.length === 0) {
        registrarFalhaAuth(req);
        return res.status(400).json({ erro: 'Código inválido ou expirado.' });
      }

      const u = rows[0];
      if (!u.reset_codigo_hash || !u.reset_expira_em || Date.now() > Number(u.reset_expira_em)) {
        return res.status(400).json({ erro: 'Código expirado. Solicite um novo código.' });
      }
      if (Number(u.reset_tentativas || 0) >= 5) {
        return res.status(429).json({ erro: 'Limite de tentativas do código excedido. Solicite um novo código.' });
      }

      if (!verificarSenha(codigo, u.reset_codigo_hash)) {
        registrarFalhaAuth(req);
        db.query('UPDATE usuarios SET reset_tentativas = reset_tentativas + 1 WHERE id = ?', [u.id]);
        return res.status(400).json({ erro: 'Código incorreto.' });
      }

      const novaSenhaHash = hashSenha(novaSenha);
      db.query(
        'UPDATE usuarios SET senha_hash = ?, reset_codigo_hash = NULL, reset_expira_em = NULL, reset_tentativas = 0 WHERE id = ?',
        [novaSenhaHash, u.id],
        async (updErr) => {
          if (updErr) return res.status(500).json({ erro: updErr.message });
          limparFalhaAuth(req);

          await enviarEmailSeguranca({
            para: u.email,
            assunto: 'Kurogane Kitchen • Senha Alterada com Sucesso',
            texto: `Olá, ${u.nome}. Sua senha no Kurogane Kitchen foi redefinida com sucesso.`,
            html: `
              <div style="font-family:sans-serif;background:#0E0E12;color:#F4F4F5;padding:24px;border-radius:12px;border:1px solid #27272A;">
                <h2 style="color:#10B981;margin:0 0 8px;">KUROGANE KITCHEN • Segurança</h2>
                <p>Olá, <strong>${u.nome}</strong>.</p>
                <p>Confirmamos que a senha da sua conta foi redefinida com sucesso.</p>
              </div>
            `
          });

          res.json({ mensagem: 'Senha redefinida com sucesso! Já pode entrar com a nova senha.' });
        }
      );
    }
  );
});

app.get('/api/auth/me', autenticar, (req, res) => {
  res.json({ usuario: req.usuario });
});

// ==================== PRATOS ====================
app.get('/api/pratos', autenticar, (req, res) => {
  db.query('SELECT * FROM pratos WHERE id_usuario = ? ORDER BY id DESC', [req.usuario.id], (err, results) => {
    if (err) return res.status(500).json({ erro: err.message });
    res.json(results);
  });
});

app.post('/api/pratos', autenticar, (req, res) => {
  const nome = String(req.body?.nome || '').trim();
  const tipo = String(req.body?.tipo || 'Geral').trim();
  const tempo = req.body?.tempo_preparo !== '' && req.body?.tempo_preparo !== undefined
    ? Math.max(0, parseInt(req.body.tempo_preparo, 10) || 0)
    : null;

  if (!nome) return res.status(400).json({ erro: 'Nome do prato é obrigatório.' });

  db.query(
    'INSERT INTO pratos (nome, tipo, tempo_preparo, id_usuario) VALUES (?, ?, ?, ?)',
    [nome, tipo || 'Geral', tempo, req.usuario.id],
    (err, result) => {
      if (err) return res.status(500).json({ erro: err.message });
      res.status(201).json({ mensagem: 'Prato cadastrado!', id: result.insertId });
    }
  );
});

app.put('/api/pratos/:id', autenticar, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const nome = String(req.body?.nome || '').trim();
  const tipo = String(req.body?.tipo || 'Geral').trim();
  const tempo = req.body?.tempo_preparo !== '' && req.body?.tempo_preparo !== undefined
    ? Math.max(0, parseInt(req.body.tempo_preparo, 10) || 0)
    : null;

  if (!id || !nome) return res.status(400).json({ erro: 'Dados inválidos.' });

  db.query(
    'UPDATE pratos SET nome = ?, tipo = ?, tempo_preparo = ? WHERE id = ? AND id_usuario = ?',
    [nome, tipo || 'Geral', tempo, id, req.usuario.id],
    (err, result) => {
      if (err) return res.status(500).json({ erro: err.message });
      if (result.affectedRows === 0) return res.status(404).json({ erro: 'Prato não encontrado.' });
      res.json({ mensagem: 'Prato atualizado!' });
    }
  );
});

app.delete('/api/pratos/:id', autenticar, (req, res) => {
  const id = parseInt(req.params.id, 10);
  db.query('DELETE FROM pratos WHERE id = ? AND id_usuario = ?', [id, req.usuario.id], (err, result) => {
    if (err) return res.status(500).json({ erro: err.message });
    if (result.affectedRows === 0) return res.status(404).json({ erro: 'Prato não encontrado.' });
    res.json({ mensagem: 'Prato excluído!' });
  });
});

// ==================== INGREDIENTES ====================
app.get('/api/ingredientes', autenticar, (req, res) => {
  db.query('SELECT * FROM ingredientes WHERE id_usuario = ? ORDER BY id DESC', [req.usuario.id], (err, results) => {
    if (err) return res.status(500).json({ erro: err.message });
    res.json(results);
  });
});

app.post('/api/ingredientes', autenticar, (req, res) => {
  const nome = String(req.body?.nome || '').trim();
  const unidade = String(req.body?.unidade || 'un').trim();
  const qtd = Math.max(0, parseFloat(req.body?.estoque_atual) || 0);

  if (!nome) return res.status(400).json({ erro: 'Nome do insumo é obrigatório.' });

  db.query(
    'INSERT INTO ingredientes (nome, unidade, estoque_atual, id_usuario) VALUES (?, ?, ?, ?)',
    [nome, unidade || 'un', qtd, req.usuario.id],
    (err, result) => {
      if (err) return res.status(500).json({ erro: err.message });
      res.status(201).json({ mensagem: 'Ingrediente cadastrado!', id: result.insertId });
    }
  );
});

app.put('/api/ingredientes/:id', autenticar, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const nome = String(req.body?.nome || '').trim();
  const unidade = String(req.body?.unidade || 'un').trim();
  const qtd = Math.max(0, parseFloat(req.body?.estoque_atual) || 0);

  if (!id || !nome) return res.status(400).json({ erro: 'Dados inválidos.' });

  db.query(
    'UPDATE ingredientes SET nome = ?, unidade = ?, estoque_atual = ? WHERE id = ? AND id_usuario = ?',
    [nome, unidade || 'un', qtd, id, req.usuario.id],
    (err, result) => {
      if (err) return res.status(500).json({ erro: err.message });
      if (result.affectedRows === 0) return res.status(404).json({ erro: 'Ingrediente não encontrado.' });
      res.json({ mensagem: 'Ingrediente atualizado!' });
    }
  );
});

app.delete('/api/ingredientes/:id', autenticar, (req, res) => {
  const id = parseInt(req.params.id, 10);
  db.query('DELETE FROM ingredientes WHERE id = ? AND id_usuario = ?', [id, req.usuario.id], (err, result) => {
    if (err) return res.status(500).json({ erro: err.message });
    if (result.affectedRows === 0) return res.status(404).json({ erro: 'Ingrediente não encontrado.' });
    res.json({ mensagem: 'Ingrediente excluído!' });
  });
});

// ==================== COZINHEIROS ====================
app.get('/api/cozinheiros', autenticar, (req, res) => {
  db.query('SELECT * FROM cozinheiros WHERE id_usuario = ? ORDER BY id DESC', [req.usuario.id], (err, results) => {
    if (err) return res.status(500).json({ erro: err.message });
    res.json(results);
  });
});

app.post('/api/cozinheiros', autenticar, (req, res) => {
  const nome = String(req.body?.nome || '').trim();
  const nivel = req.body?.nivel ? String(req.body.nivel).trim() : null;
  const especialidade = req.body?.especialidade ? String(req.body.especialidade).trim() : null;

  if (!nome) return res.status(400).json({ erro: 'Nome do profissional é obrigatório.' });

  db.query(
    'INSERT INTO cozinheiros (nome, nivel, especialidade, id_usuario) VALUES (?, ?, ?, ?)',
    [nome, nivel, especialidade, req.usuario.id],
    (err, result) => {
      if (err) return res.status(500).json({ erro: err.message });
      res.status(201).json({ mensagem: 'Cozinheiro cadastrado!', id: result.insertId });
    }
  );
});

app.put('/api/cozinheiros/:id', autenticar, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const nome = String(req.body?.nome || '').trim();
  const nivel = req.body?.nivel ? String(req.body.nivel).trim() : null;
  const especialidade = req.body?.especialidade ? String(req.body.especialidade).trim() : null;

  if (!id || !nome) return res.status(400).json({ erro: 'Dados inválidos.' });

  db.query(
    'UPDATE cozinheiros SET nome = ?, nivel = ?, especialidade = ? WHERE id = ? AND id_usuario = ?',
    [nome, nivel, especialidade, id, req.usuario.id],
    (err, result) => {
      if (err) return res.status(500).json({ erro: err.message });
      if (result.affectedRows === 0) return res.status(404).json({ erro: 'Cozinheiro não encontrado.' });
      res.json({ mensagem: 'Cozinheiro atualizado!' });
    }
  );
});

app.delete('/api/cozinheiros/:id', autenticar, (req, res) => {
  const id = parseInt(req.params.id, 10);
  db.query('DELETE FROM cozinheiros WHERE id = ? AND id_usuario = ?', [id, req.usuario.id], (err, result) => {
    if (err) return res.status(500).json({ erro: err.message });
    if (result.affectedRows === 0) return res.status(404).json({ erro: 'Cozinheiro não encontrado.' });
    res.json({ mensagem: 'Cozinheiro excluído!' });
  });
});

// ==================== RECEITAS ====================
app.get('/api/receitas/:id_prato', autenticar, (req, res) => {
  const idPrato = parseInt(req.params.id_prato, 10);
  const query = `
    SELECT r.id, r.id_ingrediente, i.nome AS ingrediente_nome, r.quantidade_necessaria, i.unidade
    FROM receitas r
    JOIN pratos p ON r.id_prato = p.id
    JOIN ingredientes i ON r.id_ingrediente = i.id
    WHERE r.id_prato = ? AND p.id_usuario = ? AND i.id_usuario = ?
  `;
  db.query(query, [idPrato, req.usuario.id, req.usuario.id], (err, results) => {
    if (err) return res.status(500).json({ erro: err.message });
    res.json(results);
  });
});

app.post('/api/receitas', autenticar, (req, res) => {
  const idPrato = parseInt(req.body?.id_prato, 10);
  const idIngrediente = parseInt(req.body?.id_ingrediente, 10);
  const qtd = parseFloat(req.body?.quantidade_necessaria);

  if (!idPrato || !idIngrediente || !(qtd > 0)) {
    return res.status(400).json({ erro: 'Prato, insumo e quantidade válida são obrigatórios.' });
  }

  db.query(
    'SELECT id FROM pratos WHERE id = ? AND id_usuario = ? LIMIT 1',
    [idPrato, req.usuario.id],
    (errPrato, rowsPrato) => {
      if (errPrato) return res.status(500).json({ erro: errPrato.message });
      if (rowsPrato.length === 0) return res.status(404).json({ erro: 'Prato não pertence à sua conta.' });

      db.query(
        'SELECT id FROM ingredientes WHERE id = ? AND id_usuario = ? LIMIT 1',
        [idIngrediente, req.usuario.id],
        (errIng, rowsIng) => {
          if (errIng) return res.status(500).json({ erro: errIng.message });
          if (rowsIng.length === 0) return res.status(404).json({ erro: 'Insumo não pertence à sua conta.' });

          db.query(
            'INSERT INTO receitas (id_prato, id_ingrediente, quantidade_necessaria) VALUES (?, ?, ?)',
            [idPrato, idIngrediente, qtd],
            (insertErr, result) => {
              if (insertErr) return res.status(500).json({ erro: insertErr.message });
              res.status(201).json({ mensagem: 'Ingrediente vinculado à receita!', id: result.insertId });
            }
          );
        }
      );
    }
  );
});

app.delete('/api/receitas/:id', autenticar, (req, res) => {
  const idReceita = parseInt(req.params.id, 10);
  const query = `
    DELETE r FROM receitas r
    JOIN pratos p ON r.id_prato = p.id
    WHERE r.id = ? AND p.id_usuario = ?
  `;
  db.query(query, [idReceita, req.usuario.id], (err, result) => {
    if (err) return res.status(500).json({ erro: err.message });
    if (result.affectedRows === 0) return res.status(404).json({ erro: 'Vínculo não encontrado.' });
    res.json({ mensagem: 'Vínculo removido da receita!' });
  });
});

app.listen(PORT, () => {
  console.log(`🚀 Servidor seguro rodando em http://localhost:${PORT}`);
});