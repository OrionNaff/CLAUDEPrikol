/**
 * Made-up rate confirmations (no real company, person or load). 555 phone numbers, invented names.
 * `want` lists what a correct reading gives; `null` means the field must stay empty.
 */
import type { RateCon } from '../../src/import/rateCon';

export interface Want {
  load?: string | null;
  loadOptions?: string[];
  rate?: string | null;
  weight?: string | null;
  trailer?: string | null;
  brokerMiles?: number | null;
  broker?: string | null;
  stops: { kind: 'pickup' | 'delivery'; address?: string; name?: string; date?: [number, number, number] | null; from?: [number, number] | null; to?: [number, number] | null; fcfs?: boolean; ref?: string }[];
}
export interface Doc { id: string; text: string; want: Want }

export const DOCS: Doc[] = [
  {
    id: 'single',
    text: `NORTHWIND HAUL BROKERAGE LLC
MC# 778812   DOT# 3301122
Phone (555) 201-4400   dispatch@northwind-haul.example

RATE CONFIRMATION
Load # NW-48213
Date: 12/20/2026

Pickup
Pinecrest Foods Distribution
4120 Industrial Blvd
Dallas, TX 75207
Date: 12/22/2026  Time: 08:00 - 14:00
PU# 55102

Delivery
Magnolia Grocers DC
2250 Fulton Industrial Blvd SW
Atlanta, GA 30336
Date: 12/23/2026  Appt: 10:00
DEL# 99821

Equipment: 53' Dry Van
Weight: 42,000 lbs
Commodity: Canned vegetables
Miles: 781
Total Carrier Pay: $2,350.00
`,
    want: {
      load: 'NW-48213', rate: '$2,350.00', weight: '42,000 lbs', trailer: "53' Dry Van", brokerMiles: 781, broker: 'NORTHWIND HAUL BROKERAGE LLC',
      stops: [
        { kind: 'pickup', name: 'Pinecrest Foods Distribution', address: '4120 Industrial Blvd, Dallas, TX 75207', date: [2026, 12, 22], from: [8, 0], to: [14, 0], ref: '55102' },
        { kind: 'delivery', name: 'Magnolia Grocers DC', address: '2250 Fulton Industrial Blvd SW, Atlanta, GA 30336', date: [2026, 12, 23], from: [10, 0], to: null, ref: '99821' },
      ],
    },
  },
  {
    id: 'multi',
    text: `Rate Confirmation — Copperline Logistics Inc.
Order Number: 600712
Stop 1 - Pick Up
Harbor Paper Mill
88 Riverside Dr
Memphis, TN 38103
12/27/2026 0700-1100
Stop 2 - Pick Up
Delta Packaging Co
1500 Commerce Rd
Little Rock, AR 72202
12/27/2026 1500-1800
Stop 3 - Delivery
Ozark Print Works
310 W Walnut St
Springfield, MO 65806
12/28/2026 0900
Stop 4 - Delivery
Prairie Office Supply
7700 Metcalf Ave
Overland Park, KS 66204
12/28/2026 1600-2000
Total Rate: $3,100.00
Trailer: Dry Van 53
`,
    want: {
      load: '600712', rate: '$3,100.00', trailer: 'Dry Van 53',
      stops: [
        { kind: 'pickup', address: '88 Riverside Dr, Memphis, TN 38103', date: [2026, 12, 27], from: [7, 0], to: [11, 0] },
        { kind: 'pickup', address: '1500 Commerce Rd, Little Rock, AR 72202', date: [2026, 12, 27], from: [15, 0], to: [18, 0] },
        { kind: 'delivery', address: '310 W Walnut St, Springfield, MO 65806', date: [2026, 12, 28], from: [9, 0], to: null },
        { kind: 'delivery', address: '7700 Metcalf Ave, Overland Park, KS 66204', date: [2026, 12, 28], from: [16, 0], to: [20, 0] },
      ],
    },
  },
  {
    id: 'columns',
    text: `BLUE MESA FREIGHT GROUP
Load # BM7731
Shipper:                                   Consignee:
Sunfield Produce                           Coastline Market Hub
900 E Buckeye Rd                           4455 E Washington Blvd
Phoenix, AZ 85034                          Los Angeles, CA 90023
12/29/2026 06:00 - 10:00                   12/30/2026 05:00 - 09:00

Equipment: Reefer
Total: $1,650.00
`,
    want: {
      load: 'BM7731', rate: '$1,650.00', trailer: 'Reefer',
      stops: [
        { kind: 'pickup', name: 'Sunfield Produce', address: '900 E Buckeye Rd, Phoenix, AZ 85034', date: [2026, 12, 29], from: [6, 0], to: [10, 0] },
        { kind: 'delivery', name: 'Coastline Market Hub', address: '4455 E Washington Blvd, Los Angeles, CA 90023', date: [2026, 12, 30], from: [5, 0], to: [9, 0] },
      ],
    },
  },
  {
    id: 'fcfs',
    text: `Load Confirmation
Load Number: 31-77420
PICKUP
Granite State Lumber
55 Mill Pond Rd
Concord, NH 03301
Date 01/05/2027 FCFS 0700-1500
DELIVERY
Keystone Builders Yard
1800 Lincoln Hwy
Lancaster, PA 17602
Date 01/06/2027 Appointment 0930
Rate: $1,400.00
`,
    want: {
      load: '31-77420', rate: '$1,400.00',
      stops: [
        { kind: 'pickup', address: '55 Mill Pond Rd, Concord, NH 03301', date: [2027, 1, 5], from: [7, 0], to: [15, 0], fcfs: true },
        { kind: 'delivery', address: '1800 Lincoln Hwy, Lancaster, PA 17602', date: [2027, 1, 6], from: [9, 30], to: null, fcfs: false },
      ],
    },
  },
  {
    id: 'false-numbers',
    text: `REDWOOD CARGO BROKERS LLC   MC 1022334   USDOT 2244668
Tel 555-330-1200  Fax 555-330-1201
Carrier: Swift Pine Trucking   MC# 445566
Order Number: RC-20931
Pickup: Valley Steel Supply
2001 S Main St
Salt Lake City, UT 84115
12/21/2026 09:00
Delivery: Mountain Frame Fabricators
45 Commerce Way
Boise, ID 83709
12/22/2026 13:00
Total pay $1,980.00
`,
    want: {
      load: 'RC-20931', rate: '$1,980.00', broker: 'REDWOOD CARGO BROKERS LLC',
      stops: [
        { kind: 'pickup', name: 'Valley Steel Supply', address: '2001 S Main St, Salt Lake City, UT 84115', date: [2026, 12, 21], from: [9, 0] },
        { kind: 'delivery', name: 'Mountain Frame Fabricators', address: '45 Commerce Way, Boise, ID 83709', date: [2026, 12, 22], from: [13, 0] },
      ],
    },
  },
  {
    id: 'false-rates',
    text: `Load # 559201
Pick Up
Lakeshore Beverage
6100 S Pulaski Rd
Chicago, IL 60629
12/26/2026 10:00-12:00
Drop
Riverbend Foods
1200 N Broadway
Minneapolis, MN 55411
12/27/2026 08:00
Charges
Line Haul: $1,800.00
Fuel Surcharge: $300.00
Detention: $50.00 per hour after 2 hours
Lumper: $200.00
TONU: $250.00
Total: $2,100.00
`,
    want: {
      load: '559201', rate: '$2,100.00',
      stops: [
        { kind: 'pickup', address: '6100 S Pulaski Rd, Chicago, IL 60629', date: [2026, 12, 26], from: [10, 0], to: [12, 0] },
        { kind: 'delivery', address: '1200 N Broadway, Minneapolis, MN 55411', date: [2026, 12, 27], from: [8, 0] },
      ],
    },
  },
  {
    id: 'missing',
    text: `Shipment confirmation
Pickup
Cedar Hollow Farms
711 County Road 12
Tupelo, MS 38804
Delivery
Bayou Fresh Market
3900 Airline Dr
Metairie, LA 70001
`,
    want: {
      load: null, rate: null, weight: null, brokerMiles: null,
      stops: [
        { kind: 'pickup', address: '711 County Road 12, Tupelo, MS 38804', date: null, from: null },
        { kind: 'delivery', address: '3900 Airline Dr, Metairie, LA 70001', date: null, from: null },
      ],
    },
  },
  {
    id: 'broker-address',
    text: `Summit Ridge Logistics, Inc.
1000 Corporate Pkwy Suite 400
Columbus, OH 43215
Load # SR-3390
Bill To: Summit Ridge Logistics
PO Box 7711
Columbus, OH 43216
Shipper
Buckeye Auto Parts
3400 Alum Creek Dr
Columbus, OH 43207
12/23/2026 07:00
Receiver
Motor City Assembly
12000 E Eight Mile Rd
Detroit, MI 48205
12/23/2026 15:00 - 17:00
Remit To: Summit Ridge Logistics, PO Box 7711, Columbus, OH 43216
Carrier Pay: $950.00
`,
    want: {
      load: 'SR-3390', rate: '$950.00',
      stops: [
        { kind: 'pickup', address: '3400 Alum Creek Dr, Columbus, OH 43207', from: [7, 0] },
        { kind: 'delivery', address: '12000 E Eight Mile Rd, Detroit, MI 48205', from: [15, 0], to: [17, 0] },
      ],
    },
  },
  {
    id: 'month-names',
    text: `IRONGATE FREIGHT SOLUTIONS
Confirmation # IG-1188
PICK UP INFORMATION
Pioneer Grain Elevator
2900 N Broadway
Wichita, KS 67219
Pickup Date: Dec 26, 2026  8am - 4pm
DELIVERY INFORMATION
Front Range Mills
5600 Brighton Blvd
Denver, CO 80216
Delivery Date: December 27, 2026 by 2:30 PM
Agreed Rate: $1,275
Mileage: 520
`,
    want: {
      load: 'IG-1188', rate: '$1,275', brokerMiles: 520,
      stops: [
        { kind: 'pickup', address: '2900 N Broadway, Wichita, KS 67219', date: [2026, 12, 26], from: [8, 0], to: [16, 0] },
        { kind: 'delivery', address: '5600 Brighton Blvd, Denver, CO 80216', date: [2026, 12, 27], from: [14, 30], to: null },
      ],
    },
  },
  {
    id: 'ocr-noise',
    text: `Load # 4S7O1
Pickup
Gulf Coast Plastics
I2O0 Port Rd
Houston, TX 77O29
I2/24/2O26 O8:OO
Delivery
Alamo Packaging
55O1 S Zarzamora St
San Antonio, TX 78224
I2/24/2O26 I5:3O
Total $1,1OO.OO
`,
    want: {
      load: '45701', rate: '$1,100.00',
      stops: [
        { kind: 'pickup', address: '1200 Port Rd, Houston, TX 77029', date: [2026, 12, 24], from: [8, 0] },
        { kind: 'delivery', address: '5501 S Zarzamora St, San Antonio, TX 78224', date: [2026, 12, 24], from: [15, 30] },
      ],
    },
  },
  {
    id: 'two-load-numbers',
    text: `Load # 88123
Order # 99456
Pickup
Desert Bloom Nursery
1400 W Elliot Rd
Tempe, AZ 85284
01/02/2027 06:00
Delivery
High Plains Garden Center
2600 Wyoming Blvd NE
Albuquerque, NM 87112
01/02/2027 18:00
Rate $1,050.00
`,
    want: {
      load: '88123', loadOptions: ['88123', '99456'], rate: '$1,050.00',
      stops: [
        { kind: 'pickup', address: '1400 W Elliot Rd, Tempe, AZ 85284', from: [6, 0] },
        { kind: 'delivery', address: '2600 Wyoming Blvd NE, Albuquerque, NM 87112', from: [18, 0] },
      ],
    },
  },
  {
    id: 'iso-dates',
    text: `Tender # T-702215
Origin: Tidewater Seafood Co
880 Terminal Blvd
Norfolk, VA 23505
Ready 2026-12-28 05:30
Destination: Piedmont Fresh Markets
4200 Wilkinson Blvd
Charlotte, NC 28208
Deliver 2026-12-28 13:00-15:00
Flat rate: $875.00
Weight 18000 lbs
`,
    want: {
      load: 'T-702215', rate: '$875.00', weight: '18000 lbs',
      stops: [
        { kind: 'pickup', name: 'Tidewater Seafood Co', address: '880 Terminal Blvd, Norfolk, VA 23505', date: [2026, 12, 28], from: [5, 30] },
        { kind: 'delivery', name: 'Piedmont Fresh Markets', address: '4200 Wilkinson Blvd, Charlotte, NC 28208', date: [2026, 12, 28], from: [13, 0], to: [15, 0] },
      ],
    },
  },
  {
    id: 'no-year-pm',
    text: `Load ID: QX4412
PU 1
Riverside Cold Storage
3100 Riverside Dr
Jacksonville, FL 32205
12/31 9:00 AM - 1:00 PM
SO 1
Peachtree Foodservice
1555 Southland Cir NW
Atlanta, GA 30318
12/31 6:00 PM
Total $1,320.00
`,
    want: {
      load: 'QX4412', rate: '$1,320.00',
      stops: [
        { kind: 'pickup', address: '3100 Riverside Dr, Jacksonville, FL 32205', from: [9, 0], to: [13, 0] },
        { kind: 'delivery', address: '1555 Southland Cir NW, Atlanta, GA 30318', from: [18, 0], to: null },
      ],
    },
  },
];

/** Field-by-field comparison: [field, ok] for each field the fixture names. */
export function score(got: RateCon, want: Want): [string, boolean][] {
  const out: [string, boolean][] = [];
  const eq = (name: string, a: unknown, b: unknown) => out.push([name, JSON.stringify(a ?? null) === JSON.stringify(b ?? null)]);
  if ('load' in want) eq('load', got.load?.value, want.load);
  if (want.loadOptions) eq('loadOptions', got.load?.options, want.loadOptions);
  if ('rate' in want) eq('rate', got.rate?.value, want.rate);
  if ('weight' in want) eq('weight', got.weight?.value, want.weight);
  if ('trailer' in want) eq('trailer', got.trailer?.value, want.trailer);
  if ('brokerMiles' in want) eq('brokerMiles', got.brokerMiles?.value, want.brokerMiles);
  if ('broker' in want) eq('broker', got.broker?.value, want.broker);
  eq('stops.count', got.stops.length, want.stops.length);
  want.stops.forEach((w, i) => {
    const g = got.stops[i];
    eq(`stop${i + 1}.kind`, g?.kind, w.kind);
    if (w.address !== undefined) eq(`stop${i + 1}.address`, g?.address?.value, w.address);
    if (w.name !== undefined) eq(`stop${i + 1}.name`, g?.name?.value, w.name);
    if (w.date !== undefined) eq(`stop${i + 1}.date`, g?.appt?.date ? [g.appt.date.y, g.appt.date.mo, g.appt.date.d] : null, w.date);
    if (w.from !== undefined) eq(`stop${i + 1}.from`, g?.appt?.from ? [g.appt.from.h, g.appt.from.mi] : null, w.from);
    if (w.to !== undefined) eq(`stop${i + 1}.to`, g?.appt?.to ? [g.appt.to.h, g.appt.to.mi] : null, w.to);
    if (w.fcfs !== undefined) eq(`stop${i + 1}.fcfs`, !!g?.appt?.fcfs, w.fcfs);
    if (w.ref !== undefined) eq(`stop${i + 1}.ref`, g?.ref?.value, w.ref);
  });
  return out;
}

