import type { ControllerQuorum } from '../overview/controllerRole';

export type BrokerStatus = 'online' | 'offline' | 'unknown';

export interface Broker {
  id: number;
  address: string;
  brokerStatus: BrokerStatus;
  rack?: string;
  version?: string;
  leaderCount: number;
  replicaCount: number;
  isrCount: number;
  diskUsage: number;
  diskTotal: number;
}

export interface PartitionAssignment {
  topic: string;
  id: number;
  leader: number | null;
  replicas: number[] | null;
  isr: number[] | null;
}

export interface BrokerSnapshot {
  clusterId?: string;
  controllerQuorum?: ControllerQuorum;
  brokers?: Broker[];
  brokerCountsComplete?: boolean;
  leaders?: number;
  replicasTotal?: number;
  underReplicated?: number;
  onlineBrokers?: number;
  brokerCount?: number;
  assignments?: PartitionAssignment[];
  assignmentsPartial?: boolean;
}

export interface BrokerEvent {
  timestamp: number;
  source: string;
  message: string;
  messageKey?: string;
  messageArgs?: unknown[];
}

export interface TopicDistribution {
  name: string;
  partitions: number;
  factors: number[];
  leaders: [number, number][];
  inSync: number;
  replicas: number;
  underReplicated: number;
  withoutLeader: number;
  leaderSpread: number;
}
