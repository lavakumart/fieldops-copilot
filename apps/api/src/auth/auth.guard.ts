import {
  type CanActivate,
  type ExecutionContext,
  createParamDecorator,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';

export type Role = 'technician' | 'supervisor';
export type TokenPayload = {
  sub: string;
  role: Role;
  /** Set on tokens for the agent, which acts for this user on @AgentAllowed() routes only. */
  agent?: true;
  /** The one work order an agent token is for. */
  workOrder?: string;
  /** Without a work order, the token can only create the one draft of this agent run. */
  run?: string;
};

/** The signed-in user, from the token. */
export const CurrentUser = createParamDecorator(
  (_: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<Request & { user: TokenPayload }>().user,
);

const PUBLIC = 'public';
const ROLES = 'roles';
const AGENT = 'agent';

/** Opens a route to callers without a token. */
export const Public = () => SetMetadata(PUBLIC, true);
/** Limits a route to these roles. Without it, any signed-in user may call the route. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

/** Opens a route to the agent's token. Every other route refuses it, so it can never submit or approve. */
export const AgentAllowed = () => SetMetadata(AGENT, true);

/** Runs on every route, so a new route needs a token unless it is marked @Public(). */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, targets)) return true;

    const request = context.switchToHttp().getRequest<Request & { user?: TokenPayload }>();
    const [scheme, token] = request.headers.authorization?.split(' ') ?? [];
    if (scheme?.toLowerCase() !== 'bearer' || !token) throw new UnauthorizedException();
    let user: TokenPayload;
    try {
      user = await this.jwt.verifyAsync<TokenPayload>(token);
    } catch {
      throw new UnauthorizedException();
    }

    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES, targets);
    if (roles && !roles.includes(user.role)) throw new ForbiddenException();
    if (user.agent) {
      const allowed = this.reflector.getAllAndOverride<boolean>(AGENT, targets);
      // On a route without an id both sides are undefined: that is creating a draft.
      if (!allowed || request.params.id !== user.workOrder) throw new ForbiddenException();
    }
    request.user = user;
    return true;
  }
}
