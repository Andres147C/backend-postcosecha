import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { UsuarioSesion } from './sesion.guard';

export const PERMISOS_KEY = 'permisos';

/**
 * Exige que el usuario tenga AL MENOS UNO de los permisos indicados.
 *
 *   @UseGuards(SesionGuard, PermisosGuard)
 *   @RequierePermisos('POST_COSECHA')
 *
 * Los permisos vienen de GET /auth/me (backend-login), que los lee de la
 * base en cada petición: un permiso quitado deja de funcionar de inmediato.
 */
export const RequierePermisos = (...permisos: string[]) => SetMetadata(PERMISOS_KEY, permisos);

@Injectable()
export class PermisosGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const { user } = context.switchToHttp().getRequest<{ user?: UsuarioSesion }>();
    // Con la contraseña temporal solo se puede ir a cambiarla (frontend-login).
    if (user?.debeCambiarClave) {
      throw new ForbiddenException('Debes cambiar tu contraseña antes de continuar');
    }

    const requeridos = this.reflector.getAllAndOverride<string[]>(PERMISOS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!requeridos?.length) return true;

    const tiene = new Set(user?.permisos ?? []);
    if (!requeridos.some((p) => tiene.has(p))) {
      throw new ForbiddenException('No tienes permisos para realizar esta acción');
    }
    return true;
  }
}
