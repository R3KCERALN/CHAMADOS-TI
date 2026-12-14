// Explicit test-only environment: never mutate process.env across test files.
import {
  createTicket as createTicketService,
  moveTicketTeam as moveTeamService,
} from '../src/lib/services';
import { saveVehicle as saveVehicleService } from '../src/lib/vehicle-service';
export const fleetTestEnv: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  APP_ENV: 'test',
  ENABLED_TEAMS_OVERRIDE: 'TI,ELETRICA,FROTA,OBRAS',
};
export const createTicket = (actorId: string, input: unknown, requesterId?: string) =>
  createTicketService(actorId, input, requesterId, fleetTestEnv);
export const moveTicketTeam = (actorId: string, ticketId: string, teamId: string) =>
  moveTeamService(actorId, ticketId, teamId, fleetTestEnv);
export const saveVehicle = (actorId: string, input: unknown) =>
  saveVehicleService(actorId, input, fleetTestEnv);
