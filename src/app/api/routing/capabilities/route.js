import { getSettings } from "@/lib/localDb";
import { policies } from "@/sse/services/autoPolicy.js";

export async function GET() {
  const settings = await getSettings();
  return Response.json({
    version: 1,
    roleFeedback: true,
    policies: settings.autoRouting === true ? policies : [],
    feedback:
      settings.autoRouting === true && settings.autoLearning !== false && settings.autoFeedback === true,
  });
}
