import { summaryText, type Historical } from '../../historical';
import odysseyI18n from '../../../i18n';
import { useTranslation as useInterfaceLanguage } from 'react-i18next';
/*
 * Copyright 2026 Egor Khomenko (Egorich88)
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/*
 * =============================================================================
 * ConsumerLagChart.tsx
 * =============================================================================
 *
 * График реального Consumer Lag.
 *
 * Backend уже хранит историю в кольцевом буфере и отдаёт её через:
 * /api/overview/consumer-lag?range=...
 *
 * Поэтому здесь больше нет генератора Math.random().
 * =============================================================================
 */

import { useEffect, useMemo, useState } from 'react';

import {
    ResponsiveContainer,
    AreaChart,
    Area,
    CartesianGrid,
    Tooltip,
    XAxis,
    YAxis
} from 'recharts';

import { useDashboardControls } from '../../../contexts/DashboardControlsContext';
import { useHistoryHint } from '../../../components/page-header/useHistoryHint';
import { RELATIVE_TIME_RANGES } from '../../../components/page-header/constants';
import KSCSelect from '../../../components/ui/select/KSCSelect';
import { useCluster } from '../../../contexts/ClusterContext';
import { ownerFetch } from '../../../security/ownerSession';
import '../styles/consumer-chart.css';
import type { ConsumerGroup } from '../types/consumer-groups.types';
import { formatLag } from '../utils/lag.utils';

type TimeRange = '15m' | '1h' | '6h' | '24h' | '72h';

const RANGE_OPTIONS: {
    value: TimeRange;
    label: string;
}[] = [
    { value: '15m', get label() { return odysseyI18n.t('interface.last15Minutes'); } },
    { value: '1h', get label() { return odysseyI18n.t('interface.lastHour'); } },
    { value: '6h', get label() { return odysseyI18n.t('interface.last6Hours'); } },
    { value: '24h', get label() { return odysseyI18n.t('interface.last24Hours2'); } },
    ...RELATIVE_TIME_RANGES.filter(r => r.id === '72h').map(r => ({
        value: r.id as TimeRange, get label() { return r.label; }
    }))
];

interface Props {
    group: ConsumerGroup | null;
}

interface LagPoint extends Historical {
    time: string;
    group: string;
    value: number;
}

export default function ConsumerLagChart({ group }: Props) {
  useInterfaceLanguage();

    const { currentCluster } = useCluster();
    const { timeRange, setTimeRange } = useDashboardControls();
    const { hint } = useHistoryHint(Boolean(group && currentCluster));

    const [range, setRange] =
        useState<TimeRange>('15m');

    const absolute = timeRange.type === 'absolute';
    const query = timeRange.type === 'absolute'
        ? new URLSearchParams({from: timeRange.from, to: timeRange.to}).toString()
        : 'range=' + range;

    const [points, setPoints] =
        useState<LagPoint[]>([]);

    const [loading, setLoading] =
        useState(false);

    useEffect(() => {

        if (!group || !currentCluster?.brokers) {
            setPoints([]);
            return;
        }

        let cancelled = false;

        const load = async () => {

            setLoading(true);

            try {

                const response = await ownerFetch(
                    `/api/overview/consumer-lag?${query}`,
                    {
                        headers: {
                            'Content-Type': 'application/json',
                            'X-Kafka-Profile-ID': currentCluster.id
                        }
                    }
                );

                if (!response.ok) {
                    throw new Error(
                        odysseyI18n.t('interface.consumerLagError', { v0: response.status })
                    );
                }

                const data = await response.json();

                if (!cancelled) {
                    setPoints(
                        (data.points ?? []).filter(
                            (point: LagPoint) =>
                                point.group === group.name && Number.isFinite(point.value)
                        )
                    );
                }

            } catch (error) {

                if (!cancelled) {
                    setPoints([]);
                    console.error(error);
                }

            } finally {

                if (!cancelled) {
                    setLoading(false);
                }
            }
        };

        void load();

        return () => {
            cancelled = true;
        };

    }, [group?.name, currentCluster?.id, currentCluster?.revision, query]);


    const chartData = useMemo(() =>
        points.map(point => ({
            time: point.time,
            lag: point.statistics?.value?.max ?? point.value,
            summary: point.statistics?.value
        })),
        [points]
    );

    if (!group) {
        return (
            <div className="consumer-chart">
                <div className="consumer-chart-header">
                    <div className="consumer-chart-title">
                        Consumer Lag
                    </div>
                </div>
                <div className="consumer-chart-empty"> {odysseyI18n.t('interface.selectAGroup')} </div>
            </div>
        );
    }

    return (
        <div className="consumer-chart">

            <div className="consumer-chart-header">

                <div className="consumer-chart-title">
                    Consumer Lag
                </div>

                <KSCSelect
                    label=""
                    value={absolute ? 'absolute' : range}
                    onChange={value => {
                        const next = RELATIVE_TIME_RANGES.find(r => r.id === value);
                        if (!next) return;
                        if (absolute) setTimeRange(next);
                        setRange(value as TimeRange);
                    }}
                    options={[...(absolute ? [{value:'absolute', label:odysseyI18n.t('interface.absoluteRange')}] : []), ...RANGE_OPTIONS.map(option => ({
                        value: option.value,
                        label: option.label,
                        title: hint(option.value)
                    }))]}
                />

            </div>

            <div className="consumer-chart-body">

                {loading && chartData.length === 0 ? (
                    <div className="consumer-chart-empty"> {odysseyI18n.t('interface.loadingData')} </div>
                ) : chartData.length === 0 ? (
                    <div className="consumer-chart-empty"> {odysseyI18n.t('interface.noLagHistoryYet')} </div>
                ) : (
                    <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={chartData}>

                            <CartesianGrid
                                vertical={false}
                                strokeDasharray="3 3"
                                stroke="var(--border-color)"
                            />

                            <XAxis
                                dataKey="time"
                                axisLine={false}
                                tickLine={false}
                                tick={{
                                    fontSize: 11,
                                    fill: 'var(--text-secondary)'
                                }}
                            />

                            <YAxis
                                axisLine={false}
                                tickLine={false}
                                tick={{
                                    fontSize: 11,
                                    fill: 'var(--text-secondary)'
                                }}
                                tickFormatter={value =>
                                    formatLag(value)
                                }
                            />

                            <Tooltip
                                formatter={(value: number, _name, item) => [
                                    summaryText(item.payload.summary) || formatLag(value),
                                    'Lag'
                                ]}
                                contentStyle={{
                                    background: 'var(--panel-bg)',
                                    border: '1px solid var(--border-color)',
                                    borderRadius: 8
                                }}
                            />

                            <Area
                                dataKey="lag"
                                stroke="var(--accent-color)"
                                fill="var(--accent-color)"
                                fillOpacity={0.2}
                                strokeWidth={2}
                            />

                        </AreaChart>
                    </ResponsiveContainer>
                )}

            </div>
        </div>
    );
}
