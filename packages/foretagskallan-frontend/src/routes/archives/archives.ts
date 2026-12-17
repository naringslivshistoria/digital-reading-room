// The prototype's fixed list: each company (depositor) with the archives it holds.
// TODO: replace with the logged-in user's own archives when the backend can list them.
export interface ArchiveGroup {
  company: string
  archives: string[]
}

export const ARCHIVE_GROUPS: ArchiveGroup[] = [
  {
    company: 'AB Wilh. Becker',
    archives: [
      'AB Alfort o Cronholm',
      'AB Wilh. Becker',
      'Alcro Beckers AB',
      'Alfort AB',
      'Beckers Galon',
      'Färgkonsult',
    ],
  },
  {
    company: 'AC-Gruppen AB',
    archives: ['Ackordscentralen Stockholm AFRY ÅF PÖYRY AB'],
  },
  {
    company: 'Mellersta och Norra Sveriges Ångpanneförening',
    archives: [
      'Svenska Ångpanneföreningarnas Centralorganisation',
      'Södra Sveriges Ångpanneförening',
      'Ångpanneföreningen',
      'Ångpanneföreningen, AB AGRIA Djurförsäkring',
      'AGRIA Djurförsäkring',
    ],
  },
  {
    company: 'Ahlsell AB',
    archives: [
      'AB Askania',
      'AB Carl Hellberg',
      'AB Egnahemspannor',
      'AB El-Håge',
      'AB Eljo Plastindustri',
      'AB Fellingsbro Verkstäder',
      'AB Frödéns Verkstäder',
      'AB Gunnar Jirving',
      'AB Gustaf E. Rylander',
      'AB H. Järnhardt o Co',
      'AB Holm o Karlström',
      'AB Hugo Asplund',
      'AB Kalmar Maskinaffär',
      'AB Lemunda Sandstensbrotts Pensionsstiftelse',
      'AB Perforerad plåt',
      'AB Rylander o Asplund',
      'AB Rör o Sanitet',
      'AB Rörprodukter',
      'AB Sanitet',
      'AB Sjöberg o Bengtsson',
      'AB SPICA',
      'AB Stenmaterial',
      'AB Svenskt Lövvirke',
      'AB Tage Johansson',
    ],
  },
]
