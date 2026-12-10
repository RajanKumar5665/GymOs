/** The most important tests in the project: Gym A must never see or touch Gym B's data. */
import { describe, expect, it, beforeAll } from 'vitest';
import pg from 'pg';
import { as, createGym, createMember, firstPlan, type TestGym } from './helpers';

let a: TestGym;
let b: TestGym;
let memberA: { id: string };

beforeAll(async () => {
  a = await createGym();
  b = await createGym();
  memberA = await createMember(a, 'Only In A');
});

describe('tenant isolation', () => {
  it('B cannot read A’s member by id (404, not 403 – existence is not leaked)', async () => {
    const res = await as(b, b.ownerToken).get(`/gym/members/${memberA.id}`);
    expect(res.status).toBe(404);
  });

  it('B’s member list does not contain A’s members', async () => {
    const res = await as(b, b.ownerToken).get('/gym/members?limit=100');
    expect(res.status).toBe(200);
    expect(res.body.data.map((m: { id: string }) => m.id)).not.toContain(memberA.id);
  });

  it('B cannot update, archive or sell a membership to A’s member', async () => {
    const plan = await firstPlan(b);
    expect((await as(b, b.ownerToken).patch(`/gym/members/${memberA.id}`, { fullName: 'Hacked' })).status).toBe(404);
    expect((await as(b, b.ownerToken).post(`/gym/members/${memberA.id}/archive`)).status).toBe(404);
    expect((await as(b, b.ownerToken).post(`/gym/members/${memberA.id}/memberships`, { planId: plan.id })).status).toBe(
      404,
    );
    const stillThere = await as(a, a.ownerToken).get(`/gym/members/${memberA.id}`);
    expect(stillThere.body.data.fullName).toBe('Only In A');
  });

  it('A’s token is rejected on B’s domain (TENANT_MISMATCH)', async () => {
    const res = await as(b, a.ownerToken).get('/gym/members');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('TENANT_MISMATCH');
  });

  it('imports only for the authenticated gym and rolls back the entire batch on a duplicate', async () => {
    const first = { fullName: 'Imported Member One', phone: '+919873421013' };
    const second = { fullName: 'Imported Member Two', phone: '+919873421014' };
    const route = '/gym/members/import';
    expect((await as(a, a.ownerToken).post(route, { members: [first] })).status).toBe(201);
    // Phone identity is tenant-local for member profiles.
    expect((await as(b, b.ownerToken).post(route, { members: [first] })).status).toBe(201);
    const duplicate = await as(b, b.ownerToken).post(route, { members: [second, first] });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('MEMBER_PHONE_EXISTS');
    const search = await as(b, b.ownerToken).get('/gym/members?q=Imported%20Member%20Two');
    expect(search.body.data).toEqual([]);
    expect((await as(b, a.ownerToken).post(route, { members: [second] })).status).toBe(403);
  });

  it('the app DB role cannot read gym tables without a tenant set (RLS fails closed)', async () => {
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      await expect(client.query('SELECT count(*) FROM gym.members')).rejects.toThrow();
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [b.id]);
      const r = await client.query('SELECT count(*)::int AS n FROM gym.members WHERE id = $1', [memberA.id]);
      expect(r.rows[0].n).toBe(0); // even WITHOUT a tenant_id filter, RLS hides A's row
      await expect(client.query(`INSERT INTO gym.settings (tenant_id) VALUES ($1)`, [a.id])).rejects.toThrow(
        /row-level security/,
      );
      await client.query('ROLLBACK');
    } finally {
      await client.end();
    }
  });
});
