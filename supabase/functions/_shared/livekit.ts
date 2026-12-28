// Token di accesso LiveKit (JWT HS256) firmato qui, sul server: la chiave segreta non arriva mai all'app.
// Segreti letti dall'ambiente della funzione: LIVEKIT_URL (wss://...), LIVEKIT_API_KEY, LIVEKIT_API_SECRET.
const enc = new TextEncoder();
const b64url = (data: Uint8Array | string) => {
  const bytes = typeof data === 'string' ? enc.encode(data) : data;
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

export function livekitConfigured(): boolean {
  return !!(Deno.env.get('LIVEKIT_URL') && Deno.env.get('LIVEKIT_API_KEY') && Deno.env.get('LIVEKIT_API_SECRET'));
}

async function sign(claims: Record<string, unknown>, ttlSeconds: number): Promise<string> {
  const key = Deno.env.get('LIVEKIT_API_KEY')!;
  const secret = Deno.env.get('LIVEKIT_API_SECRET')!;
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64url(JSON.stringify({ iss: key, nbf: now - 10, exp: now + ttlSeconds, ...claims }));
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(`${header}.${payload}`)));
  return `${header}.${payload}.${b64url(sig)}`;
}

export async function livekitToken(input: { room: string; identity: string; name: string; ttlSeconds: number }): Promise<{ url: string; token: string }> {
  const token = await sign({ sub: input.identity, name: input.name, video: { room: input.room, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true } }, input.ttlSeconds);
  return { url: Deno.env.get('LIVEKIT_URL')!, token };
}

/** Chiude la stanza per tutti (chi è dentro viene disconnesso). Vero se la stanza c'era e si è chiusa, falso se non esisteva già più. */
export async function livekitDeleteRoom(room: string): Promise<boolean> {
  const host = Deno.env.get('LIVEKIT_URL')!.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:').replace(/\/+$/, '');
  const token = await sign({ video: { roomCreate: true, roomAdmin: true, room } }, 60);
  const res = await fetch(`${host}/twirp/livekit.RoomService/DeleteRoom`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ room }),
  });
  if (res.ok) return true;
  if (res.status === 404) return false;
  throw new Error(`LiveKit DeleteRoom ${res.status}`);
}
