import { describe, expect, it } from 'vitest';
import { buildAppIconSvgDataUri } from '../../utils/appIcon';
import {
  filterFrenchOpenDataDatasets,
  getScheduleProvider,
  RawTransportDataset
} from '../scheduleProvider';

describe('scheduleProvider & appIcon', () => {
  it('exposes the estimated fallback schedule provider', () => {
    const provider = getScheduleProvider();
    expect(provider.id).toBe('estimated-offline');
    expect(provider.isRealtimeCapable).toBe(false);
  });

  it('generates valid SVG data URIs for app icons', () => {
    const uri = buildAppIconSvgDataUri('neon');
    expect(uri.startsWith('data:image/svg+xml,')).toBe(true);
    expect(decodeURIComponent(uri)).toContain('#0EA5E9');
  });

  it('filters transport.data.gouv.fr datasets to matching public-transit feeds only', () => {
    const sample: RawTransportDataset[] = [
      {
        type: 'carpooling-areas',
        title: 'Base nationale des lieux de covoiturage',
        slug: 'covoiturage',
        resources: [{ format: 'csv' }]
      },
      {
        type: 'public-transit',
        title: 'Réseaux urbains de la Métropole Aix-Marseille-Provence',
        slug: 'aix-marseille',
        publisher: { name: 'Métropole AMP' },
        covered_area: [{ nom: 'Aix-Marseille-Provence' }],
        resources: [{ format: 'GTFS' }, { format: 'gtfs-rt' }]
      },
      {
        type: 'public-transit',
        title: 'Réseau urbain TCL',
        slug: 'tcl-lyon',
        covered_area: [{ nom: 'Métropole de Lyon' }],
        resources: [{ format: 'GTFS' }]
      }
    ];

    const aixFeeds = filterFrenchOpenDataDatasets(sample, 'Aix-en-Provence');
    expect(aixFeeds).toHaveLength(1);
    expect(aixFeeds[0].datasetTitle).toContain('Aix-Marseille');
    expect(aixFeeds[0].hasRealtime).toBe(true);

    const lyonFeeds = filterFrenchOpenDataDatasets(sample, 'Lyon');
    expect(lyonFeeds).toHaveLength(1);
    expect(lyonFeeds[0].datasetTitle).toContain('TCL');
    expect(lyonFeeds[0].hasRealtime).toBe(false);

    expect(filterFrenchOpenDataDatasets(sample, 'Montréal')).toHaveLength(0);
  });
});
