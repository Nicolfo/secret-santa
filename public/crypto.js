// All the cryptography runs here, in the browser. The server never sees the password,
// the keys or any readable name.
//
//   password + salt --PBKDF2--> master key --HKDF--> auth token (proves you know the password)
//                                          \--HKDF--> AES-GCM key (encrypts names and draws)
//
// The invite link carries the master key after the "#", a part of the URL browsers never send.
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const PBKDF2_ITERATIONS = 600_000;
// Every text is padded to this size before encryption, so the length of a name leaks nothing.
export const MAX_TEXT_BYTES = 64;
// The description gets a larger fixed size. It is always stored, even when empty, so the server
// cannot tell whether a group has one.
export const MAX_DESCRIPTION_BYTES = 1024;

export const toBase64Url = (bytes) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const fromBase64Url = (text) =>
  Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export const randomBytes = (length) => crypto.getRandomValues(new Uint8Array(length));

export const byteLength = (text) => encoder.encode(text).length;

export async function deriveMasterKey(password, salt) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITERATIONS }, material, 256);
  return new Uint8Array(bits);
}

export async function keysFromMaster(master) {
  const material = await crypto.subtle.importKey('raw', master, 'HKDF', false, ['deriveBits', 'deriveKey']);
  const params = (info) => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: encoder.encode(info) });
  const auth = await crypto.subtle.deriveBits(params('secret-santa/auth'), material, 256);
  const key = await crypto.subtle.deriveKey(params('secret-santa/enc'), material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return { auth: toBase64Url(new Uint8Array(auth)), key };
}

// `context` ties a ciphertext to its place (group + role + position): a blob moved to
// another row or another group fails to decrypt.
export async function seal(key, text, context, size = MAX_TEXT_BYTES) {
  const data = encoder.encode(text);
  if (data.length > size) throw new Error('Testo troppo lungo');
  const padded = new Uint8Array(size);
  padded.set(data);
  const iv = randomBytes(12);
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(context) }, key, padded);
  const out = new Uint8Array(iv.length + cipher.byteLength);
  out.set(iv);
  out.set(new Uint8Array(cipher), iv.length);
  return toBase64Url(out);
}

export async function open(key, blob, context) {
  const bytes = fromBase64Url(blob);
  const plain = new Uint8Array(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: encoder.encode(context) }, key, bytes.subarray(12)),
  );
  const end = plain.indexOf(0);
  return decoder.decode(plain.subarray(0, end === -1 ? plain.length : end));
}

function randomInt(max) {
  const limit = Math.floor(2 ** 32 / max) * max; // rejection sampling: no modulo bias
  const box = new Uint32Array(1);
  do crypto.getRandomValues(box); while (box[0] >= limit);
  return box[0] % max;
}

// Random permutation where nobody draws themselves: result[giver] = receiver.
export function drawAssignments(count) {
  for (;;) {
    const receivers = Array.from({ length: count }, (_, i) => i);
    for (let i = count - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [receivers[i], receivers[j]] = [receivers[j], receivers[i]];
    }
    if (receivers.every((receiver, giver) => receiver !== giver)) return receivers;
  }
}

// Draws and encrypts a whole group. Returns the body for POST /api/groups and the master key.
export async function buildGroup(groupName, password, names, description = '') {
  const saltBytes = randomBytes(16);
  const salt = toBase64Url(saltBytes);
  const master = await deriveMasterKey(password, saltBytes);
  const { auth, key } = await keysFromMaster(master);
  const receivers = drawAssignments(names.length);
  const participants = await Promise.all(
    names.map(async (name, i) => ({
      name: await seal(key, name, `${salt}|name|${i}`),
      assignment: await seal(key, names[receivers[i]], `${salt}|draw|${i}`),
    })),
  );
  const body = {
    salt,
    auth,
    name: await seal(key, groupName, `${salt}|group`),
    description: await seal(key, description, `${salt}|description`, MAX_DESCRIPTION_BYTES),
    participants,
  };
  return { master, body };
}
