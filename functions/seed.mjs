// Sample seed data disabled — iMoments runs purely on authentic user-created exhibitions & moments.
// Automatically soft-deletes any legacy sample rooms left over from earlier deployments.

const LEGACY_SEED_SLUGS = [
  'sunset-1815',
  'desk-setup',
  'campus-cats',
  'commute-1830',
  'camp-party',
];

export async function ensureSeed(db) {
  for (const slug of LEGACY_SEED_SLUGS) {
    try {
      await db.from('rooms').update({ visibility: 'deleted' }).eq('slug', slug).select('id');
    } catch {
      // Non-fatal if table is empty or row does not exist
    }
  }
}
