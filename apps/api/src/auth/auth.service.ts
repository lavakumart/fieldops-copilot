import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { compare, hash } from 'bcryptjs';
import pg from 'pg';
import type { Role, TokenPayload } from './auth.guard.js';

// Compared when the email is unknown, so response time does not reveal which emails exist.
const unknownUserHash = hash('no such user', 12);

@Injectable()
export class AuthService {
  constructor(
    @Inject(pg.Pool) private readonly pool: pg.Pool,
    private readonly jwt: JwtService,
  ) {}

  async login(email: string, password: string): Promise<{ accessToken: string }> {
    const { rows } = await this.pool.query<{ id: string; password_hash: string; role: Role }>(
      'SELECT id, password_hash, role FROM users WHERE email = $1',
      [email.toLowerCase()],
    );
    const user = rows.at(0);
    const matches = await compare(password, user?.password_hash ?? (await unknownUserHash));
    if (!user || !matches) throw new UnauthorizedException('Wrong email or password.');
    const payload: TokenPayload = { sub: user.id, role: user.role };
    return { accessToken: await this.jwt.signAsync(payload) };
  }

  /** A short token for the agent, to create the draft of one run or to read and revise one work order. */
  agentToken(technicianId: string, use: { run: string } | { workOrder: string }): Promise<string> {
    const payload: TokenPayload = { sub: technicianId, role: 'technician', agent: true, ...use };
    return this.jwt.signAsync(payload, { expiresIn: '5m' });
  }
}
