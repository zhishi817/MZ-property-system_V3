# Suggested public listings

Inventory note captured on 6 December 2026. This is a content recommendation only; no database was accessed or changed.

## Current public inventory

The read-only public endpoint `https://www.mzproperty.com.au/api/properties` returned three published properties, all in Docklands:

- Waterfront 1BR Docklands Apt Free Parking
- Waterfront 1BR Docklands Apt
- Waterfront 1BR Docklands Apt with Free Parking

These are the only listings that can be recommended from confirmed public data in this review. A representative Docklands selection can use all three while the public inventory is this small.

No published CBD, Southbank, St Kilda or South Melbourne property was returned. The repository contains Melbourne CBD and Southbank records in `backend/src/store.ts`, and Docklands records in `scripts/mz124-bills-pilot-fixture.sql`, but those are local fallback or explicitly synthetic QA fixtures. They must not be presented as real guest inventory. Do not nominate a property for another area until it appears in the published public endpoint.

## Recommended area coverage

| Area | Confirmed representative listing | Recommendation |
| --- | --- | --- |
| Docklands | The three published waterfront one-bedroom listings above | Keep a varied set of hero images and descriptions so guests can distinguish them after display-only unit numbers are removed. |
| Melbourne CBD | None published in the endpoint snapshot | Publish one guest-ready listing through the CMS when the business has approved its content. |
| Southbank | None published in the endpoint snapshot | Publish one guest-ready listing through the CMS when the business has approved its content. |
| St Kilda | None published in the endpoint snapshot | Publish one guest-ready listing through the CMS when the business has approved its content. |
| South Melbourne | None published in the endpoint snapshot | Publish one guest-ready listing through the CMS when the business has approved its content. |

For every proposed listing, use a natural public `hero_title`, an approved description, region, capacity, images, amenities, house rules and any starting-price label before publication. The website now removes unit-style numbers after apartment/free-parking title cues, but the cleaner long-term source remains a complete marketing title in the CMS.

## How publication works

Publishing should use the existing admin guest-site workflow, not SQL:

1. Open the guest-site property module implemented in `frontend/src/app/guest-site/properties/page.tsx`.
2. Choose **编辑并发布** for an unpublished property, complete the readiness fields, then choose **发布**. The page calls `submitEditor('publish')` and sends a `PATCH` request to `/cms/guest-site/properties/:propertyId` with `is_published: true`.
3. The backend handler in `backend/src/modules/guest_site.ts` validates `publish_readiness` before saving. Public property queries in the same module include only non-archived rows with `is_published = true`.
4. Confirm the listing appears through the read-only public properties endpoint and on `/properties`.

No migration or direct SQL update is required for the existing publish action. Direct SQL would bypass readiness validation and the established admin audit boundary, so it should not be used for normal publication.
