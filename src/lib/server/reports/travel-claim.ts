/**
 * Reseräkningen (`reports.travelClaim`, #2296): en jurists bilresor under en
 * period, ur utläggen som bär resan de ersätter (`expenses.trip`, #2292).
 * Förebild: advokatrapporten (`lawyer-report.ts`). Klienten bygger filen.
 *
 * Med kommer alla juristens utlägg med resa i perioden, oavsett om de kommer
 * ur resförslaget eller från + Milersättning och oavsett om de är fakturerade.
 * Att erhålla räknas ur resan (mil × kr/mil), inte ur utläggets belopp: det är
 * juristens egen ersättning och följer inte en ändring på fakturasidan.
 */
import { mileageAmountOre, type ExpenseTrip } from "@/lib/shared/mileage-rate";
import type { ExpenseId, OrganizationId, UserId } from "@/lib/shared/schemas/ids";
import { stockholmDay, stockholmPeriod } from "@/lib/shared/stockholm-time";
import type { LawyerReportExpense } from "../repositories/expense-repository";
import type { Repositories } from "../repositories/repositories";

/** En bilresa i reseräkningen. Beloppet i öre. */
export interface TravelClaimTrip {
  expenseId: ExpenseId;
  /** Resans datum, svensk kalenderdag `YYYY-MM-DD`. */
  date: string;
  matterNumber: string;
  title: string;
  from: string;
  to: string;
  mil: number;
  krPerMil: number;
  /** Att erhålla: mil × kr/mil, i hela öre. */
  amountOre: number;
}

/** Reseräkningen för en jurist och en period. */
export interface TravelClaim {
  user: { id: UserId; name: string };
  period: { from: string; to: string };
  trips: TravelClaimTrip[];
}

/** Period (svenska kalenderdagar) och juristen. */
export interface TravelClaimInput {
  from: string;
  to: string;
  userId: UserId;
}

type TravelClaimRepos = Pick<Repositories, "users" | "expenses">;
/** Det reseräkningen läser ur ett utlägg. */
type TripExpense = Pick<LawyerReportExpense, "id" | "date" | "trip" | "matter">;

function tripRow(e: TripExpense, trip: ExpenseTrip, matter: { matterNumber: string; title: string }): TravelClaimTrip {
  return {
    expenseId: e.id,
    date: stockholmDay(e.date),
    matterNumber: matter.matterNumber,
    title: matter.title,
    from: trip.from,
    to: trip.to,
    mil: trip.mil,
    krPerMil: trip.krPerMil,
    amountOre: mileageAmountOre(trip.mil, trip.krPerMil),
  };
}

/** Utläggen som bär en resa → reseräkningens rader. Utlägg utan resa (tåg, parkering) hoppas över. */
export function travelClaimTrips(expenses: readonly TripExpense[]): TravelClaimTrip[] {
  return expenses.flatMap((e) => (e.trip && e.matter ? [tripRow(e, e.trip, e.matter)] : []));
}

/** Hämta juristens resor i perioden; `null` när juristen inte finns i byrån. */
export async function loadTravelClaim(
  repos: TravelClaimRepos, org: OrganizationId, input: TravelClaimInput,
): Promise<TravelClaim | null> {
  const { from, to } = stockholmPeriod(input.from, input.to);
  const [user, expenses] = await Promise.all([
    repos.users.getByIdInOrg(input.userId, org),
    repos.expenses.listForLawyerInPeriod(org, input.userId, from, to),
  ]);
  if (!user) return null;
  return {
    user: { id: user.id, name: user.name },
    period: { from: input.from, to: input.to },
    trips: travelClaimTrips(expenses),
  };
}
