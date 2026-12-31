import { Schedule } from "../../components/BusinessParts";
import { BusinessScreen } from "../../components/BusinessScreen";

// When items are handed over.
export default function Times() {
  return (
    <BusinessScreen title="Pickup times" form>
      {(wall, reload) => <Schedule wall={wall} reload={reload} />}
    </BusinessScreen>
  );
}
