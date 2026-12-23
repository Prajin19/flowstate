import { publicErrorMessage } from "@/lib/api-error";
import { WeeklyReviewClient } from "@/components/weekly-review-client";
import { getWeeklyReview } from "@/services/review-service";

export const dynamic = "force-dynamic";

export default async function ReviewPage() {
  try {
    const initialReview = await getWeeklyReview();
    return <WeeklyReviewClient initialReview={initialReview} />;
  } catch (err) {
    const dbError = publicErrorMessage(err);
    return <WeeklyReviewClient initialReview={null} dbError={dbError} />;
  }
}
