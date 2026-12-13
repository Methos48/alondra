// Chat (general y de clan) y clanes persistentes.
const CLAN_NAME = /^[\p{L}\p{N}][\p{L}\p{N} _-]{1,18}[\p{L}\p{N}]$/u;
const CONTROL = /[\u0000-\u001f\u007f]/g;
export const CLAN_MAX_MEMBERS = 30;
export const CHAT_MAX_LENGTH = 200;
export const MAX_FRIENDS = 100;
const CHAT_INTERVAL_MS = 700;
const USER_ID = /^[a-f0-9-]{36}$/i;
const USERNAME = /^[A-Za-z0-9_]{1,20}$/;
const dmChannel = (a, b) => (a < b ? `dm:${a}:${b}` : `dm:${b}:${a}`);

function cleanText(value, max) {
  if (typeof value !== 'string') return null;
  const text = value.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim();
  return text.length <= max ? text : null;
}

export class Social {
  constructor(games) {
    this.games = games;
    this.lastChat = new Map();
  }

  handle(user, message) {
    switch (message.type) {
      case 'chat.history': return this.history(user, message), true;
      case 'chat.send': return this.chat(user, message), true;
      case 'clan.info': return this.sendClan(user), true;
      case 'clan.list': return this.listClans(user, message), true;
      case 'clan.create': return this.createClan(user, message), true;
      case 'clan.join': return this.joinClan(user, message), true;
      case 'clan.leave': return this.leaveClan(user), true;
      case 'clan.decorate': return this.decorateClan(user, message), true;
      case 'clan.subleader': return this.subleader(user, message), true;
      case 'clan.dissolve': return this.dissolveClan(user), true;
      case 'friend.list': return this.sendFriends(user), true;
      case 'friend.request': return this.requestFriend(user, message), true;
      case 'friend.accept': return this.acceptFriend(user, message), true;
      case 'friend.remove': return this.removeFriend(user, message), true;
      case 'dm.history': return this.dmHistory(user, message), true;
      case 'dm.send': return this.dmSend(user, message), true;
      default: return false;
    }
  }

  get db() { return this.games.db; }
  error(user, message) { this.games.to(user, { type: 'social.error', message }); }
  forget(userId) { this.lastChat.delete(userId); }

  clanName(userId) {
    try { return typeof this.db.clanOf === 'function' ? this.db.clanOf(userId)?.name ?? 'Sin clan' : 'Sin clan'; }
    catch { return 'Sin clan'; }
  }

  channel(user, value) {
    if (value === 'global') return 'global';
    if (value !== 'clan') return null;
    const clan = this.db.clanOf(user.id);
    return clan ? `clan:${clan.id}` : '';
  }

  history(user, message) {
    const channel = this.channel(user, message.channel);
    if (channel === null) return this.error(user, 'Canal de chat inválido');
    if (channel === '') return this.games.to(user, { type: 'chat.history', channel: 'clan', messages: [] });
    this.games.to(user, { type: 'chat.history', channel: message.channel, messages: this.db.chatHistory(channel) });
  }

  chat(user, message) {
    const channel = this.channel(user, message.channel);
    if (channel === null) return this.error(user, 'Canal de chat inválido');
    if (channel === '') return this.error(user, 'Únete a un clan para usar el chat del clan');
    const text = cleanText(message.text, CHAT_MAX_LENGTH);
    if (!text) return this.error(user, `Escribe un mensaje de 1 a ${CHAT_MAX_LENGTH} caracteres`);
    const now = Date.now();
    if (now - (this.lastChat.get(user.id) ?? 0) < CHAT_INTERVAL_MS) return this.error(user, 'Espera un momento antes de enviar otro mensaje');
    this.lastChat.set(user.id, now);
    const saved = this.db.addChat(channel, user.id, text);
    const encoded = JSON.stringify({ type: 'chat.message', channel: message.channel, message: saved });
    const targets = channel === 'global' ? null : new Set(this.db.clanMembers(channel.slice(5)).map(member => member.id));
    for (const connection of this.games.connections.values()) {
      if (!targets || targets.has(connection.user.id)) this.games.to(connection.user, encoded);
    }
  }

  clanInfo(userId) {
    const clan = this.db.clanOf(userId);
    if (!clan) return null;
    const members = this.db.clanMembers(clan.id).map(member => ({
      username: member.username, leader: member.id === clan.leader_id, subleader: Boolean(member.subleader),
      online: this.games.connections.has(member.id)
    }));
    return { id: clan.id, name: clan.name, description: clan.description, max: CLAN_MAX_MEMBERS, members,
      decoration: this.db.clanDecoration(clan.id) };
  }

  sendClan(user) { this.games.to(user, { type: 'clan.info', clan: this.clanInfo(user.id) }); }

  refreshClan(clanId) {
    for (const member of this.db.clanMembers(clanId)) {
      if (this.games.connections.has(member.id)) this.sendClan(member);
    }
  }

  listClans(user, message) {
    const query = message.query === undefined ? '' : cleanText(message.query, 20);
    if (query === null) return this.error(user, 'Búsqueda inválida');
    this.games.to(user, { type: 'clan.list', clans: this.db.listClans(query), max: CLAN_MAX_MEMBERS });
  }

  createClan(user, message) {
    const name = cleanText(message.name, 20);
    const description = message.description === undefined ? '' : cleanText(message.description, 120);
    if (!name || !CLAN_NAME.test(name)) return this.error(user, 'Nombre del clan: 3 a 20 letras, números, espacios, guion o guion bajo');
    if (description === null) return this.error(user, 'La descripción admite hasta 120 caracteres');
    const result = this.db.createClan(user.id, name, description);
    if (result.error) return this.error(user, result.error);
    this.sendClan(user);
  }

  joinClan(user, message) {
    if (typeof message.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(message.id)) return this.error(user, 'Clan inválido');
    const result = this.db.joinClan(user.id, message.id, CLAN_MAX_MEMBERS);
    if (result.error) return this.error(user, result.error);
    this.refreshClan(result.id);
  }

  leaveClan(user) {
    const result = this.db.leaveClan(user.id);
    if (!result) return this.error(user, 'No perteneces a ningún clan');
    this.sendClan(user);
    if (!result.deleted) this.refreshClan(result.id);
  }

  decorateClan(user, message) {
    if (typeof message.id !== 'string' || !USER_ID.test(message.id) ||
        typeof message.actionId !== 'string' || !USER_ID.test(message.actionId) ||
        !Number.isSafeInteger(message.revision) || message.revision < 0 ||
        !message.action || typeof message.action !== 'object' || Array.isArray(message.action)) {
      return this.error(user, 'Acción de clan inválida');
    }
    const result = this.db.clanDecorationAction(user, message.id, message.actionId, message.revision, message.action);
    if (result.error) {
      this.sendClan(user);
      return this.games.to(user, { type: 'clan.action', actionId: message.actionId, error: result.error });
    }
    this.refreshClan(result.id);
    this.games.to(user, { type: 'clan.action', actionId: message.actionId });
  }

  subleader(user, message) {
    if (typeof message.username !== 'string' || !USERNAME.test(message.username) || typeof message.enabled !== 'boolean') {
      return this.error(user, 'Sublíder inválido');
    }
    const result = this.db.setClanSubleader(user.id, message.username, message.enabled);
    if (result.error) return this.error(user, result.error);
    this.refreshClan(result.id);
  }

  dissolveClan(user) {
    const result = this.db.dissolveClan(user.id);
    if (result.error) return this.error(user, result.error);
    for (const member of result.members) if (this.games.connections.has(member.id)) this.sendClan(member);
  }

  /** Avisa a los compañeros de clan y a los amigos cuando alguien entra o sale del servidor. */
  presence(user) {
    if (typeof this.db.clanOf !== 'function') return;
    try {
      const clan = this.db.clanOf(user.id);
      if (clan) this.refreshClan(clan.id);
      for (const friend of this.db.friendsOf(user.id)) {
        if (friend.status === 'accepted' && this.games.connections.has(friend.id)) this.sendFriends(friend);
      }
    } catch (error) { console.error('No se pudo actualizar el clan o los amigos:', error); }
  }

  sendFriends(user) {
    const friends = [], incoming = [], outgoing = [];
    for (const row of this.db.friendsOf(user.id)) {
      const entry = { id: row.id, username: row.username };
      if (row.status === 'accepted') friends.push({ ...entry, online: this.games.connections.has(row.id) });
      else (row.requester === user.id ? outgoing : incoming).push(entry);
    }
    this.games.to(user, { type: 'friend.list', friends, incoming, outgoing, max: MAX_FRIENDS });
  }

  refreshFriends(...users) {
    for (const user of users) if (this.games.connections.has(user.id)) this.sendFriends(user);
  }

  otherUser(user, message) {
    if (typeof message.id !== 'string' || !USER_ID.test(message.id) || message.id === user.id) {
      this.error(user, 'Jugador inválido');
      return null;
    }
    return { id: message.id };
  }

  requestFriend(user, message) {
    if (typeof message.username !== 'string' || !USERNAME.test(message.username)) return this.error(user, 'Nombre de jugador inválido');
    const other = this.db.userByName(message.username);
    if (!other) return this.error(user, `No existe el jugador ${message.username}`);
    if (other.id === user.id) return this.error(user, 'No puedes agregarte a ti mismo');
    const result = this.db.requestFriend(user.id, other.id, MAX_FRIENDS);
    if (result.error) return this.error(user, result.error);
    const accepted = result.status === 'accepted';
    this.games.to(user, { type: 'friend.notice', message: accepted
      ? `¡Ahora eres amigo de ${other.username}!` : `Invitación de amistad enviada a ${other.username}` });
    this.games.to(other, { type: 'friend.notice', invite: !accepted, message: accepted
      ? `${user.username} aceptó tu invitación de amistad` : `${user.username} te invitó a ser su amigo. Revisa Chat › Privado` });
    this.refreshFriends(user, other);
  }

  acceptFriend(user, message) {
    const other = this.otherUser(user, message);
    if (!other) return;
    const current = this.db.friendship(user.id, other.id);
    if (current?.status !== 'pending' || current.requester !== other.id) return this.error(user, 'La solicitud ya no existe');
    const result = this.db.requestFriend(user.id, other.id, MAX_FRIENDS);
    if (result.error) return this.error(user, result.error);
    this.games.to(other, { type: 'friend.notice', message: `${user.username} aceptó tu invitación de amistad` });
    this.refreshFriends(user, other);
  }

  /** Rechaza, cancela o elimina una amistad y borra la conversación privada. */
  removeFriend(user, message) {
    const other = this.otherUser(user, message);
    if (!other) return;
    if (!this.db.removeFriend(user.id, other.id)) return this.error(user, 'La amistad ya no existe');
    this.db.deleteChannel(dmChannel(user.id, other.id));
    this.refreshFriends(user, other);
  }

  areFriends(user, other) {
    if (this.db.friendship(user.id, other.id)?.status === 'accepted') return true;
    this.error(user, 'Solo puedes escribir a tus amigos');
    return false;
  }

  dmHistory(user, message) {
    const other = this.otherUser(user, message);
    if (!other || !this.areFriends(user, other)) return;
    this.games.to(user, { type: 'dm.history', id: other.id, messages: this.db.chatHistory(dmChannel(user.id, other.id)) });
  }

  dmSend(user, message) {
    const other = this.otherUser(user, message);
    if (!other || !this.areFriends(user, other)) return;
    const text = cleanText(message.text, CHAT_MAX_LENGTH);
    if (!text) return this.error(user, `Escribe un mensaje de 1 a ${CHAT_MAX_LENGTH} caracteres`);
    const now = Date.now();
    if (now - (this.lastChat.get(user.id) ?? 0) < CHAT_INTERVAL_MS) return this.error(user, 'Espera un momento antes de enviar otro mensaje');
    this.lastChat.set(user.id, now);
    const saved = this.db.addChat(dmChannel(user.id, other.id), user.id, text);
    this.games.to(user, { type: 'dm.message', id: other.id, message: saved });
    this.games.to(other, { type: 'dm.message', id: user.id, message: saved });
  }
}
