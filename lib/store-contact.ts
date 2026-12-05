/* The one place the shop's human contact details live. The storefront's
   contact band, the assistant's hand-off, and the structured data all read
   from here, so a changed number is changed everywhere in one edit. */
export const STORE_CONTACT = {
  email: "contact@example.com",
  whatsapp: "+8801712345678",
  /* wa.me wants the number without a plus or separators. */
  whatsappLink: "https://wa.me/8801712345678",
} as const;
