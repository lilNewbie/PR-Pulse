import type { Role } from 'shared'
import pool from './pool'

interface MemberRow {
  team_id: number
  user_id: number
  role: Role
}

export async function getMemberRole(userId: number): Promise<Role | null> {
  const { rows } = await pool.query<MemberRow>(
    'SELECT role FROM members WHERE user_id = $1 LIMIT 1',
    [userId],
  )
  return rows[0]?.role ?? null
}

export async function countTeamMembers(teamId: number): Promise<number> {
  const { rows } = await pool.query<{ count: string }>(
    'SELECT COUNT(*) as count FROM members WHERE team_id = $1',
    [teamId],
  )
  return parseInt(rows[0].count, 10)
}

export async function countLeads(teamId: number): Promise<number> {
  const { rows } = await pool.query<{ count: string }>(
    "SELECT COUNT(*) as count FROM members WHERE team_id = $1 AND role = 'lead'",
    [teamId],
  )
  return parseInt(rows[0].count, 10)
}

export async function upsertMember(teamId: number, userId: number, role: Role): Promise<void> {
  await pool.query(
    `INSERT INTO members (team_id, user_id, role)
     VALUES ($1, $2, $3)
     ON CONFLICT (team_id, user_id) DO NOTHING`,
    [teamId, userId, role],
  )
}

export async function getTeamId(): Promise<number | null> {
  const { rows } = await pool.query<{ id: number }>('SELECT id FROM teams LIMIT 1')
  return rows[0]?.id ?? null
}

export async function createTeam(name: string): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    'INSERT INTO teams (name) VALUES ($1) RETURNING id',
    [name],
  )
  return rows[0].id
}

export type UpdateRoleResult =
  | { status: 'not_found' }
  | { status: 'last_lead' }
  | { status: 'ok'; member: { id: number; login: string; role: Role } }

// US-06 (design.md section 4). Changes the role of a member of the caller's team. Locks the team's member rows so
// two concurrent demotions can't both pass the "at least one Lead" check.
export async function updateMemberRole(callerUserId: number, memberUserId: number, role: Role): Promise<UpdateRoleResult> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows: team } = await client.query<{ team_id: string }>(
      'SELECT team_id FROM members WHERE user_id = $1 LIMIT 1',
      [callerUserId],
    )
    const teamId = team[0]?.team_id
    if (!teamId) {
      await client.query('ROLLBACK')
      return { status: 'not_found' }
    }

    const { rows: members } = await client.query<{ user_id: string; role: Role }>(
      'SELECT user_id, role FROM members WHERE team_id = $1 ORDER BY user_id FOR UPDATE',
      [teamId],
    )
    const target = members.find((m) => Number(m.user_id) === memberUserId)
    if (!target) {
      await client.query('ROLLBACK')
      return { status: 'not_found' }
    }
    const leads = members.filter((m) => m.role === 'lead').length
    if (target.role === 'lead' && role !== 'lead' && leads <= 1) {
      await client.query('ROLLBACK')
      return { status: 'last_lead' }
    }

    await client.query('UPDATE members SET role = $1 WHERE team_id = $2 AND user_id = $3', [role, teamId, memberUserId])
    const { rows: user } = await client.query<{ login: string }>('SELECT login FROM users WHERE id = $1', [memberUserId])
    await client.query('COMMIT')
    return { status: 'ok', member: { id: memberUserId, login: user[0].login, role } }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}
