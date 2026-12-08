import type { DisplayItem } from "@moodify/shared/types";
import EntitySectionCard from "@/components/home/EntitySectionCard";

/** Swipeable row of cards for the phone profile. */
const CardStrip = ({ items }: { items: DisplayItem[] }) => (
  <div className="-mx-4 flex gap-1 overflow-x-auto whitespace-nowrap px-4 [scrollbar-width:none]">
    {items.map((item) => (
      <div key={item._id} className="shrink-0">
        <EntitySectionCard item={item} songsOnly={[]} />
      </div>
    ))}
  </div>
);

export default CardStrip;
