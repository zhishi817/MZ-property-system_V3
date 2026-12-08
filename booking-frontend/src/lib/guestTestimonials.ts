export type GuestTestimonial = {
  title: string
  body: string
  author: string
  rating: number
}

export const FEATURED_GUEST_TESTIMONIALS: readonly GuestTestimonial[] = [
  {
    title: '“Amazing Home, Amazing Team”',
    body: 'What an amazing place to stay! Centrally located and within walking distance of everything I required! Ming was a wonderful host! Very helpful! I can’t wait to come back and stay again!',
    author: 'Jacinda',
    rating: 5,
  },
  {
    title: '“Surpassed All My Expectations!”',
    body: 'Very convenient, great amenities and communication from the host. The building is well maintained and would return anytime visiting Melbourne.',
    author: 'Justin',
    rating: 5,
  },
  {
    title: '“I Couldn’t Be Happier with the House”',
    body: 'We stayed at 3 Airbnbs while in Melbourne and this was the best by far. Close to multiple tram stops, excellent accommodation with wonderful views — super responsive host and very good amenities in the house.',
    author: 'Ben',
    rating: 5,
  },
]
