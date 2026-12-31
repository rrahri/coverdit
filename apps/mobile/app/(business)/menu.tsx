import { MenuList } from "../../components/BusinessParts";
import { BusinessScreen } from "../../components/BusinessScreen";
import { Txt } from "../../components/Txt";

// What the business offers. An admin adds, changes, pauses and removes items; an
// employee sees them and, where Coverdit allows, puts the business's own up.
export default function Menu() {
  return (
    <BusinessScreen title="Menu" form>
      {(wall, reload) => (
        <>
          {wall.can.items ? null : (
            <Txt kind="soft">
              An admin of the business adds and changes what is on the menu.
            </Txt>
          )}
          <MenuList wall={wall} reload={reload} />
        </>
      )}
    </BusinessScreen>
  );
}
