import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { generateOgBannerSvg, sanitizeRoomCode, escapeXml } from '../src/og-image.js';

describe('OpenGraph Banner Image Generator', () => {
  it('should correctly escape XML/HTML characters to prevent SVG syntax corruption', () => {
    const raw = '<script>alert("xss" & \'test\')</script>';
    const escaped = escapeXml(raw);
    assert.ok(!escaped.includes('<script>'));
    assert.ok(escaped.includes('&lt;script&gt;'));
    assert.ok(escaped.includes('&quot;xss&quot;'));
    assert.ok(escaped.includes('&amp;'));
    assert.ok(escaped.includes('&apos;test&apos;'));
  });

  it('should sanitize and format room codes safely', () => {
    assert.equal(sanitizeRoomCode('a7b9k2'), 'A7B9K2');
    assert.equal(sanitizeRoomCode('mine-9x42'), 'MINE-9X42');
    assert.equal(sanitizeRoomCode('  code-123  '), 'CODE-123');
    assert.equal(sanitizeRoomCode('bad@code!#$'), 'BADCODE');
    assert.equal(sanitizeRoomCode(''), 'CRAFT-ROOM');
  });

  it('should generate valid 1200x630 SVG with real protocol labels and no P2P Mesh hardcodes', () => {
    const svg = generateOgBannerSvg({
      code: 'A7B9K2',
      serverVersion: 'Paper 1.20.4',
      networkMode: 'Playit.gg',
      security: 'Защищённый канал',
      statusText: 'СЕТЬ АКТИВНА',
    });

    assert.ok(svg.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
    assert.ok(svg.includes('viewBox="0 0 1200 630"'));
    assert.ok(svg.includes('width="1200"'));
    assert.ok(svg.includes('height="630"'));
    assert.ok(svg.includes('#0f172a'), 'Should contain dark background #0f172a');
    assert.ok(svg.includes('chunkPattern'), 'Should contain chunk grid pattern');
    assert.ok(svg.includes('Craft'), 'Should contain CraftSphere branding');
    assert.ok(svg.includes('Sphere'), 'Should contain CraftSphere branding');
    assert.ok(svg.includes('КОД:'), 'Should contain room code label');
    assert.ok(svg.includes('A7B9K2'), 'Should contain the specified room code');
    assert.ok(svg.includes('Paper 1.20.4'), 'Should contain server version card');
    assert.ok(svg.includes('Playit.gg'), 'Should contain real protocol label');
    assert.ok(svg.includes('Защищённый канал'), 'Should contain security card');
    assert.equal(svg.includes('P2P Mesh'), false, 'Should not contain legacy P2P Mesh hardcode');

    const defaultSvg = generateOgBannerSvg({ code: 'B8K3M4' });
    assert.equal(defaultSvg.includes('P2P Mesh'), false);
    assert.ok(defaultSvg.includes('Playit.gg'));
  });

  it('should respond with image/svg+xml on Fastify /api/og/:code endpoint', async () => {
    const app = Fastify({ logger: false });

    app.get('/api/og/:code', async (req, reply) => {
      const { code } = req.params as { code: string };
      const svg = generateOgBannerSvg({
        code: sanitizeRoomCode(code),
        serverVersion: 'Paper 1.20.4',
        networkMode: 'ZeroTier L2',
        security: 'Защищённый канал',
      });
      reply.header('Content-Type', 'image/svg+xml; charset=utf-8');
      return reply.send(svg);
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/og/A7B9K2',
    });

    assert.equal(res.statusCode, 200);
    assert.ok(res.headers['content-type']?.includes('image/svg+xml'));
    assert.ok(res.body.includes('A7B9K2'));
    assert.ok(res.body.includes('ZeroTier L2'));
    assert.ok(res.body.includes('1200'));
    assert.ok(res.body.includes('630'));
  });
});
