import type { Role } from '../generated/prisma/client';

export function isRequesterRole(role: Role): boolean {
  return role === 'FUNCIONARIO' || role === 'GESTOR';
}
