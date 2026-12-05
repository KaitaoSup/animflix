import { Router } from 'express';
import { createPartyStore, isValidPartyCode, isValidMemberId } from '../services/partyService.js';
import { partyPassCookie } from '../utils/access.js';

// Visionnage à plusieurs : création d'une salle, flux d'événements (SSE) et actions des membres.
// Créer une salle demande un compte ; le code de salle sert ensuite de clé d'accès : pas besoin de
// compte pour rejoindre un ami. Tant qu'il est connecté à la salle, l'invité peut lire les flux
// (cookie de laissez-passer posé par le flux d'événements, vérifié par src/utils/access.js).

const router = Router();
export const partyStore = createPartyStore();

const HEARTBEAT_MS = 25000;

function sendError(res, err) {
  res.status(err.status || 500).json({ error: err.message || 'Erreur' });
}

router.post('/api/party', (req, res) => {
  // Sans cette garde, n'importe qui obtiendrait un laissez-passer de lecture en créant sa propre salle
  if (!req.user) return res.status(401).json({ error: 'Connectez-vous à votre compte Animflix pour créer une salle.' });
  try {
    res.json({ code: partyStore.create() });
  } catch (err) {
    sendError(res, err);
  }
});

router.get('/api/party/:code', (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  const party = isValidPartyCode(code) ? partyStore.get(code) : null;
  if (!party) return res.status(404).json({ error: 'Salle introuvable ou expirée' });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ code, members: party.members.size });
});

router.get('/api/party/:code/events', (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  const memberId = String(req.query.member || '');
  if (!isValidPartyCode(code) || !isValidMemberId(memberId)) {
    return res.status(400).json({ error: 'Code de salle ou identifiant invalide' });
  }
  const name = req.query.name || req.user?.username;

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    'Set-Cookie': partyPassCookie(code, memberId)
  });
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  let leave = null;
  try {
    leave = partyStore.join(code, memberId, name, send);
  } catch (err) {
    send('error', { error: err.message, status: err.status || 500 });
    return res.end();
  }

  const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);
  req.on('close', () => {
    clearInterval(heartbeat);
    if (leave) leave();
  });
});

router.post('/api/party/:code/action', (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  const memberId = String(req.body?.member || '');
  if (!isValidPartyCode(code) || !isValidMemberId(memberId)) {
    return res.status(400).json({ error: 'Code de salle ou identifiant invalide' });
  }
  try {
    const state = partyStore.act(code, memberId, req.body);
    res.json({ ok: true, seq: state.seq });
  } catch (err) {
    sendError(res, err);
  }
});

export default router;
