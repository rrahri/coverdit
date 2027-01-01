import { RiseIn } from "@coverdit/ui";
import { View } from "react-native";
import {
  Checklist,
  Counter,
  Logo,
  StoreNumber,
  Waiting,
} from "../../components/BusinessParts";
import { BusinessScreen, NoBusiness } from "../../components/BusinessScreen";
import { Txt } from "../../components/Txt";
import { useBusiness } from "../../lib/business";
import { shared } from "../../lib/styles";

// The counter: hand over what people claimed, and see what is being held. For a
// business still waiting for approval, where it stands.
export default function Today() {
  const { pending, reload } = useBusiness();
  const waiting = pending.map((business) => (
    <Waiting key={business.id} business={business} reload={reload} />
  ));
  return (
    <BusinessScreen
      title="Today"
      form
      empty={
        waiting.length ? (
          <View style={{ gap: 14 }}>{waiting}</View>
        ) : (
          <NoBusiness />
        )
      }
    >
      {(wall, again) => (
        <RiseIn style={{ gap: 14 }}>
          <Logo
            id={wall.id}
            name={wall.name}
            logoUrl={wall.logoUrl}
            reload={again}
            canChange={wall.can.logo}
          />
          {wall.can.logo &&
          (wall.kind === "many_locations" || wall.storeNumber) ? (
            <StoreNumber wall={wall} reload={again} />
          ) : null}
          {wall.can.items ? <Checklist wall={wall} /> : null}
          {wall.live ? null : (
            <View style={shared.notice}>
              <Txt style={shared.grow}>
                {wall.can.items
                  ? "This wall is not public yet. You can get it ready now: add what you offer and when people can pick up. People will see it once Coverdit has approved the business."
                  : "This wall is not public yet. People will see it once Coverdit has approved the business."}
              </Txt>
            </View>
          )}
          <Counter wall={wall} reload={again} />
          {waiting}
        </RiseIn>
      )}
    </BusinessScreen>
  );
}
