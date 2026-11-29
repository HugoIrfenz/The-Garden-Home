import type { EventRule } from '@garden-house/contracts';

export const DEFAULT_EVENT_RULES: EventRule[] = [
  {
    id: 'storm_open_fragile_window_damage',
    version: 1,
    enabled: true,
    name: 'Storm damages open fragile windows',
    trigger: {
      eventType: 'WEATHER_CHANGED',
      filters: { weather: 'storm' },
    },
    targetSelector: {
      entityTagsAll: ['fragile', 'weather-sensitive', 'openable'],
    },
    conditions: [
      { field: 'world.weather', op: 'eq', value: 'storm' },
      { field: 'entity.state.open', op: 'eq', value: true },
      { field: 'entity.properties.weatherExposure', op: 'gte', value: 0.5 },
    ],
    delaySimMinutes: 30,
    cooldownSimMinutes: 60,
    probability: 0.7,
    effects: [{ type: 'DAMAGE_OBJECT', amount: 30 }],
  },
];
