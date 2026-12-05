import type { WebSocketServer } from 'ws';

export interface RelayLimits {
  maxClientsPerRoom: number;
  maxStep: number;
  maxHitRange: number;
  maxDamage: number;
  hitsPerSecond: number;
  joinTimeoutMs: number;
  idleTimeoutMs: number;
  pulseMs: number;
  maxChatLength: number;
  minY: number;
  maxY: number;
}

export interface RelayOptions extends Partial<RelayLimits> {
  allowedOrigins?: string[];
}

export interface RelayStats {
  rooms: { id: string; clients: number; host: string | null }[];
  players: number;
}

export declare const LIMITS: RelayLimits;

export declare function createRelay(options?: RelayOptions): {
  attach(server: { on(event: string, listener: (...args: any[]) => void): unknown }): WebSocketServer;
  stats(): RelayStats;
  limits: RelayLimits;
};
