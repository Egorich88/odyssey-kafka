export interface ControllerQuorum {
  clusterId: string;
  source: string;
  leaderId: number;
  epoch: number;
  voterIds: number[];
}

// Старый controller:boolean может быть получен из случайного Metadata.ControllerID.
// Роль показывается только по подтверждённому кворуму того же Kafka Cluster ID.
type QuorumData = { clusterId?: string; controllerQuorum?: ControllerQuorum } | null;

export function brokerKRaftRole(id: number, data?: QuorumData): 'active' | 'standby' | 'brokerOnly' | null {
  const q = data?.controllerQuorum;
  if (!data?.clusterId || q?.clusterId !== data.clusterId || q.source !== 'describe_quorum'
    || !Number.isInteger(q.epoch) || q.epoch < 0 || !Number.isInteger(q.leaderId) || q.leaderId < 0
    || !Array.isArray(q.voterIds) || q.voterIds.some(value => !Number.isInteger(value) || value < 0)
    || new Set(q.voterIds).size !== q.voterIds.length || !q.voterIds.includes(q.leaderId)) return null;
  return id === q.leaderId ? 'active' : q.voterIds.includes(id) ? 'standby' : 'brokerOnly';
}

export function controllerRole(id: number, data?: QuorumData): 'active' | 'standby' | null {
  const role = brokerKRaftRole(id, data);
  return role === 'brokerOnly' ? null : role;
}
