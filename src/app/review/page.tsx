import { publicErrorMessage } from "@/lib/api-error";
import { requirePageUser } from "@/lib/current-user";
import { WeeklyReviewClient } from "@/components/weekly-review-client";
import { getWeeklyReview } from "@/services/review-service";

export const dynamic = "force-dynamic";

export default async function ReviewPage() {
  const user = await requirePageUser("/review");
  try {
    const initialReview = await getWeeklyReview(user.id);
    return <WeeklyReviewClient userId={user.id} initialReview={initialReview} />;
  } catch (err) {
    const dbError = publicErrorMessage(err);
    return <WeeklyReviewClient userId={user.id} initialReview={null} dbError={dbError} />;
  }
}
