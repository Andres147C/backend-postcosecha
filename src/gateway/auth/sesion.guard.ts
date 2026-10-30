import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** Usuario autenticado, tal como lo devuelve backend-login en GET /auth/me. */
export interface UsuarioSesion {
  sub: number;
  cedula: string;
  correo: string;
  nombres: string;
  apellidos: string;
  rol: string;
  debeCambiarClave: boolean;
  /** Códigos de permiso efectivos (rol + carrera + delegados), leídos de la base. */
  permisos: string[];
}

interface PerfilAuth {
  id: number;
  cedula: string;
  correo: string;
  nombres: string;
  apellidos: string;
  rol: string;
  debe_cambiar_clave?: boolean;
  permisos?: string[];
}

/**
 * Valida la sesión con el servicio de autenticación compartido
 * (backend-login): le reenvía el token y usa el perfil que devuelve.
 *
 * Este proyecto no verifica firmas JWT ni consulta token_session por su
 * cuenta: toda esa lógica vive en un solo lugar. Así no hace falta compartir
 * el JWT_SECRET, y una sesión cerrada, una cuenta desactivada o un cambio de
 * rol se reflejan aquí en la siguiente petición.
 */
@Injectable()
export class SesionGuard implements CanActivate {
  private readonly authUrl: string;

  constructor(config: ConfigService) {
    this.authUrl = (config.get<string>('AUTH_URL') ?? 'http://localhost:3001').replace(/\/+$/, '');
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const authorization: string | undefined = request.headers.authorization;
    if (!authorization?.startsWith('Bearer ')) {
      throw new UnauthorizedException('Token inválido o expirado');
    }

    let respuesta: Response;
    try {
      respuesta = await fetch(`${this.authUrl}/auth/me`, {
        headers: { Authorization: authorization },
      });
    } catch {
      throw new ServiceUnavailableException('No se pudo conectar con el servicio de autenticación');
    }

    if (respuesta.status === 401) {
      const cuerpo = (await respuesta.json().catch(() => ({}))) as { message?: string };
      throw new UnauthorizedException(cuerpo.message ?? 'Sesión inválida, inicia sesión nuevamente');
    }
    if (!respuesta.ok) {
      throw new ServiceUnavailableException('El servicio de autenticación respondió con un error');
    }

    const perfil = (await respuesta.json()) as PerfilAuth;
    const usuario: UsuarioSesion = {
      sub: perfil.id,
      cedula: perfil.cedula,
      correo: perfil.correo,
      nombres: perfil.nombres,
      apellidos: perfil.apellidos,
      rol: perfil.rol,
      debeCambiarClave: !!perfil.debe_cambiar_clave,
      permisos: perfil.permisos ?? [],
    };
    request.user = usuario;
    return true;
  }
}
