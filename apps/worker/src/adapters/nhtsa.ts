import { vehicleKey } from '@mera/matching';
import { getJson, type SourceAdapter } from './types.js';

/** One result of https://api.nhtsa.gov/recalls/recallsByVehicle. */
export interface NhtsaRecall {
  Manufacturer?: string;
  NHTSACampaignNumber: string;
  parkIt?: boolean;
  parkOutSide?: boolean;
  overTheAirUpdate?: boolean;
  ReportReceivedDate?: string;
  Component?: string;
  Summary?: string;
  Consequence?: string;
  Remedy?: string;
  Notes?: string;
  ModelYear?: string;
  Make?: string;
  Model?: string;
}

/** NHTSA dates are day/month/year ("23/04/2020"). */
function nhtsaDate(s: string | undefined): string | null {
  const m = s?.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return m ? `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}` : null;
}

const title = (s: string) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

/**
 * US vehicle recalls (NHTSA). The public API is searched per vehicle, so the run asks for every
 * make, model and year users have (or the vehicles a run names: an item just added is looked up
 * at once). Free, no key. Each campaign and vehicle is one record.
 */
export const nhtsaRecalls: SourceAdapter = {
  key: 'nhtsa_recalls',
  async fetchRecords(ctx) {
    const base = String(ctx.config.endpoint ?? 'https://api.nhtsa.gov/recalls/recallsByVehicle');
    const asked = ctx.payload.vehicles as string[] | undefined;
    const vehicles = asked?.length ? asked : await ctx.watchedVehicles();
    const max = Number(ctx.config.max_vehicles ?? 2000);
    const out: { id: string; payload: unknown }[] = [];
    for (const v of vehicles.slice(0, max)) {
      const [make, model, year] = v.split('|');
      if (!make || !model || !year) continue;
      const url = `${base}?make=${encodeURIComponent(make)}&model=${encodeURIComponent(model)}&modelYear=${encodeURIComponent(year)}`;
      const res = await getJson<{ Count?: number; results?: NhtsaRecall[] }>(ctx.fetch, url);
      for (const r of res?.results ?? []) {
        if (!r.NHTSACampaignNumber) continue;
        out.push({
          id: `${r.NHTSACampaignNumber}|${vehicleKey(r.Make, r.Model, r.ModelYear) ?? v}`,
          payload: r,
        });
      }
    }
    return out;
  },
  normalize(record) {
    const r = record.payload as NhtsaRecall;
    const key = vehicleKey(r.Make, r.Model, r.ModelYear);
    if (!r.NHTSACampaignNumber || !key) return null;
    const vehicle = `${r.ModelYear} ${title(r.Make!)} ${title(r.Model!)}`;
    const urgent = r.parkIt || r.parkOutSide;
    return {
      sourceReference: record.id,
      title:
        `${vehicle}: ${r.Component ? title(r.Component) : 'safety'} recall (${r.NHTSACampaignNumber})`.slice(
          0,
          1000,
        ),
      description: [r.Summary, r.Notes].filter(Boolean).join('\n\n').slice(0, 20000) || null,
      hazard:
        [
          r.Consequence,
          r.parkIt && 'NHTSA advises: do not drive this vehicle until it is repaired.',
          r.parkOutSide && 'NHTSA advises: park outside and away from buildings until it is repaired.',
        ]
          .filter(Boolean)
          .join('\n')
          .slice(0, 5000) || null,
      remedy:
        [r.Remedy, r.overTheAirUpdate && 'The fix can be installed over the air.']
          .filter(Boolean)
          .join('\n')
          .slice(0, 5000) || null,
      severity: urgent ? 'high' : 'unknown',
      severityRaw: urgent ? (r.parkIt ? 'Park it' : 'Park outside') : null,
      status: 'ongoing',
      officialUrl: `https://www.nhtsa.gov/recalls?nhtsaId=${encodeURIComponent(r.NHTSACampaignNumber)}`,
      publishedAt: nhtsaDate(r.ReportReceivedDate),
      countries: ['US'],
      categoryKeys: ['vehicles'],
      products: [
        {
          brand: r.Make ? title(r.Make) : null,
          name: `${title(r.Model ?? '')} ${r.ModelYear ?? ''}`.trim(),
          description: r.Component ?? null,
          categoryKey: 'vehicles',
          identifiers: [{ type: 'VEHICLE', value: key }],
        },
      ],
    };
  },
};
