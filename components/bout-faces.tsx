import * as Flags from "country-flag-icons/react/3x2";
import Image from "next/image";
import Link from "next/link";
import { getDisplayName, getFighterInitials, isUsablePhoto } from "@/lib/display";
import { getDisplayImageUrl } from "@/lib/image-proxy";
import type { Locale } from "@/lib/locale-config";
import { localizePath } from "@/lib/locale-path";

type Fighter = {
  id: string;
  slug: string;
  name: string;
  nameRu: string | null;
  photoUrl: string | null;
  record: string | null;
  country: string;
};

const flags = new Map<string, typeof Flags.US>([
  ["США", Flags.US], ["USA", Flags.US], ["ОАЭ", Flags.AE],
  ["Англия", Flags.GB_ENG], ["England", Flags.GB_ENG],
  ["Шотландия", Flags.GB_SCT], ["Scotland", Flags.GB_SCT],
  ["Южная Корея", Flags.KR], ["Великобритания", Flags.GB]
]);
for (const language of ["en", "ru"]) {
  const regions = new Intl.DisplayNames(language, { type: "region", fallback: "none" });
  for (const [code, Flag] of Object.entries(Flags)) {
    if (!/^[A-Z]{2}$/.test(code)) continue;
    const name = regions.of(code);
    if (name) flags.set(name, Flag);
    flags.set(code, Flag);
  }
}

export function CountryFlag({ country }: { country: string }) {
  const Flag = flags.get(country.trim());
  return Flag ? <Flag width={20} height={14} aria-label={country} /> : null;
}

export function BoutFaces({ fight, locale, featured = false }: {
  fight: { fighterA: Fighter; fighterB: Fighter; winnerFighterId?: string | null };
  locale: Locale;
  featured?: boolean;
}) {
  return (
    <div className={featured ? "bout-faces featured" : "bout-faces"}>
      {[fight.fighterA, fight.fighterB].map(fighter => {
        const name = getDisplayName(fighter, locale);
        return (
          <Link key={fighter.id} href={localizePath(`/fighters/${fighter.slug}`, locale)}
            className={fight.winnerFighterId === fighter.id ? "bout-winner" : undefined}>
            <span className="bout-photo" aria-hidden="true">
              {isUsablePhoto(fighter.photoUrl) ? (
                <Image src={getDisplayImageUrl(String(fighter.photoUrl))} alt="" fill priority={featured}
                  sizes={featured ? "(max-width: 640px) 42vw, 260px" : "100px"} />
              ) : getFighterInitials(name)}
            </span>
            <span>
              <strong>{name}</strong>
              {featured && <small><CountryFlag country={fighter.country} /> {fighter.record}</small>}
            </span>
          </Link>
        );
      })}
      <i aria-hidden="true">VS</i>
    </div>
  );
}

export function ChanceBar({ label, left, right }: { label: string; left: number; right: number }) {
  return (
    <div className="chance-bar">
      <b>{left}%</b><span>{label}</span><b>{right}%</b>
      <div aria-hidden="true"><div style={{ width: left + "%" }} /></div>
    </div>
  );
}
