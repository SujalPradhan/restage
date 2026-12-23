import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { createHmac } from 'node:crypto';
import { invalid } from './errors.js';

const blocked = new net.BlockList();
for (const [ip, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) blocked.addSubnet(ip, bits, 'ipv4');
// Only global unicast IPv6 is allowed, without the ranges that wrap an IPv4 address.
const global6 = new net.BlockList(); global6.addSubnet('2000::', 3, 'ipv6');
for (const [ip, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) blocked.addSubnet(ip, bits, 'ipv6');
export const isPublic = (ip) => (net.isIPv4(ip) ? !blocked.check(ip, 'ipv4') : net.isIPv6(ip) && global6.check(ip, 'ipv6') && !blocked.check(ip, 'ipv6'));

export function checkWebhook(value, allowed) {
  if (value == null) return null;
  const bad = (m) => invalid(`webhookUrl: ${m}`, [{ field: 'webhookUrl', message: m }]);
  let u;
  if (typeof value !== 'string' || value.length > 2000) throw bad('must be a web address');
  try { u = new URL(value); } catch { throw bad('must be a web address'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw bad('must start with http:// or https://');
  if (u.username || u.password) throw bad('must not contain a user name or password');
  if (allowed.includes(u.host) || allowed.includes(u.hostname)) return u.href;
  const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (net.isIP(host) ? !isPublic(host) : !host.includes('.') || /\.(localhost|local|internal|home|lan|arpa)$/.test(host)) throw bad('must point to a public address');
  return u.href;
}

function post(url, body, headers, open) {
  return new Promise((ok, no) => {
    const u = new URL(url), lookup = (host, opts, done) => dns.lookup(host, { ...opts, all: true }, (e, list) => {
      if (e) { done(e); return; }
      if (!open && list.some((a) => !isPublic(a.address))) { done(new Error('The address is not public')); return; }
      if (opts.all) done(null, list); else done(null, list[0].address, list[0].family);
    });
    const req = (u.protocol === 'https:' ? https : http).request(u, { method: 'POST', lookup, headers: { 'content-type': 'application/json', 'content-length': body.length, 'user-agent': 'Restage-Webhook', ...headers }, signal: AbortSignal.timeout(10000) }, (res) => { res.resume(); ok(res.statusCode); });
    req.on('error', no); req.end(body);
  });
}

// Up to three attempts. Any 2xx answer counts as delivered. Redirects are not followed.
export async function deliver(url, payload, { allowed, secret, delays = [2000, 10000] }) {
  const u = new URL(url), open = allowed.includes(u.host) || allowed.includes(u.hostname), body = Buffer.from(JSON.stringify(payload));
  const headers = secret ? { 'x-restage-signature': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}` } : {};
  const result = { attempts: 0, delivered: false, status: null, error: null };
  for (;;) {
    result.attempts++;
    try { result.status = await post(url, body, headers, open); result.error = null; result.delivered = result.status >= 200 && result.status < 300; if (!result.delivered) result.error = `HTTP ${result.status}`; } catch (e) { result.status = null; result.error = e.name === 'TimeoutError' ? 'Timed out' : e.code ?? e.message; }
    if (result.delivered || result.attempts > delays.length) return result;
    await new Promise((r) => setTimeout(r, delays[result.attempts - 1]).unref());
  }
}
