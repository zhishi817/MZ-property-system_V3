export type GuestTestimonial = {
  title: string
  body: string
  author: string
}

export const FEATURED_GUEST_TESTIMONIALS: readonly GuestTestimonial[] = [
  {
    title: '“Amazing Home, Amazing Team”',
    body: 'What an amazing place to stay! Centrally located and within walking distance of everything I required! Ming was a wonderful host! Very helpful! I can’t wait to come back and stay again!',
    author: 'Jacinda',
  },
  {
    title: '“Surpassed All My Expectations!”',
    body: 'Very convenient, great amenities and communication from the host. The building is well maintained and would return anytime visiting Melbourne.',
    author: 'Justin',
  },
  {
    title: '“I Couldn’t Be Happier with the House”',
    body: 'Close to multiple tram stops, excellent accommodation with wonderful views — super responsive host and very good amenities in the house.',
    author: 'Ben',
  },
]
