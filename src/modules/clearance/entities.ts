import { randomUUID } from 'node:crypto'
import { defineEntity, p } from '@mikro-orm/core'

// A member's request for a clearance certificate, Rule 175 (docs/research/plan-clearance.md, issue 155). Plain uuid columns and no foreign keys; the services keep the links.
// open_marker is 1 while the request is open and null after, so with the unique key one person has at most one open request in a body, however many officers press at once.
// The Treasurer's statement (indebted, clear_to, discharged_on and who made it: the sign-in's id and the office, never a name or an address; the name is read when shown, and an erased person shows as such) is filled in by clearance.state and printed as "stated by the Treasurer". Days are 'YYYY-MM-DD'.
const ClearanceRequestSchema = defineEntity({
  name: 'ClearanceRequest',
  tableName: 'clearance_requests',
  uniques: [{ name: 'clearance_requests_open', properties: ['personId', 'body', 'openMarker'] }],
  indexes: [{ properties: ['body', 'status'] }],
  checks: [
    { name: 'clearance_requests_body', expression: "body is not null and body in ('lodge', 'chapter')" },
    { name: 'clearance_requests_status', expression: "status is not null and status in ('open', 'withdrawn', 'issued')" },
    { name: 'clearance_requests_channel', expression: "channel is not null and channel in ('in_person', 'letter', 'email')" },
    { name: 'clearance_requests_delivered_how', expression: "delivered_how is null or delivered_how in ('handed', 'posted')" },
    { name: 'clearance_requests_post_reference', expression: "post_reference is null or delivered_how = 'posted'" },
    { name: 'clearance_requests_marker_state', expression: "(status = 'open' and open_marker is not null and open_marker = 1) or (status <> 'open' and open_marker is null)" },
  ],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    body: p.string().length(8),
    personId: p.uuid(),
    requestedOn: p.string().length(10),
    channel: p.string().length(10),
    status: p.string().length(10).default('open'),
    openMarker: p.smallint().nullable(),
    indebted: p.boolean().nullable(),
    clearTo: p.string().length(10).nullable(),
    dischargedOn: p.string().length(10).nullable(),
    statedAt: p.datetime().length(3).nullable(),
    statedByUserId: p.uuid().nullable(),
    statedByOffice: p.string().length(120).nullable(),
    issuedAt: p.datetime().length(3).nullable(), // the certificate is made once; nothing of it is kept: the PDF is made on demand from the facts stored here (issued_case holds the case read at issuing, no names)
    issuedByUserId: p.uuid().nullable(),
    issuedByOffice: p.string().length(120).nullable(),
    issuedCase: p.text().nullable(),
    templateVersion: p.smallint().nullable(),
    createdBy: p.uuid(),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    updatedAt: p.datetime().length(3).onCreate(() => new Date()),
    // After the columns of the first migration (the restore test compares the order).
    deliveredHow: p.string().length(10).nullable(), // how it was given: 'handed' or 'posted'; recorded facts only, no copy of the certificate
    deliveredOn: p.string().length(10).nullable(),
    postReference: p.string().length(60).nullable(), // the post office's reference, only when posted
    deliveredAt: p.datetime().length(3).nullable(),
    deliveredByUserId: p.uuid().nullable(),
    deliveredByOffice: p.string().length(120).nullable(),
  },
})
export class ClearanceRequest extends ClearanceRequestSchema.class {}
ClearanceRequestSchema.setClass(ClearanceRequest)
