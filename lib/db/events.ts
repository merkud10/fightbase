import type { EventStatus } from "@prisma/client";
import { cache } from "react";

import { eventNightWindowBounds, isWithinEventNightWindow } from "@/lib/event-night";
import { isContenderSeries } from "@/lib/event-results";
import { sortFightsForCard } from "@/lib/fight-card";
import { addToRoiBucket, emptyRoiBucket, resolvePickRoiUnits, roiPercent } from "@/lib/prediction-roi";
import { resolveValuePick, resolveValueUnits } from "@/lib/prediction-value";
import { resolveAiPickVerdict, resolvePredictionVerdict } from "@/lib/prediction-verdict";
import { eventSlugPrefixCandidates, pickFightSlugByTokens } from "@/lib/event-slug-redirect";
import { predictionStatsDateFilter } from "@/lib/prediction-stats-window";
import { prisma } from "@/lib/prisma";
import { buildPublicArticleImageWhere, hasRenderablePublicArticleImage } from "./articles";

type EventsPageFilters = {
  promotion?: string;
  status?: string;
  page?: number;
  perPage?: number;
};

const EVENTS_PER_PAGE = 12;

export const getEventsPageData = cache(async function getEventsPageData(filters: EventsPageFilters = {}) {
  const validStatuses: EventStatus[] = ["upcoming", "live", "completed"];
  const normalizedStatus = validStatuses.includes(filters.status as EventStatus) ? (filters.status as EventStatus) : undefined;
  const promotionSlug = "ufc";
  const perPage = filters.perPage ?? EVENTS_PER_PAGE;
  const page = Math.max(1, filters.page ?? 1);

  const eventWhere = {
    promotion: { slug: promotionSlug },
    ...(normalizedStatus ? { status: normalizedStatus } : {})
  };

  const [totalCount, events, promotions] = await Promise.all([
    prisma.event.count({ where: eventWhere }),
    prisma.event.findMany({
      where: eventWhere,
      orderBy: [{ status: "asc" }, { date: normalizedStatus === "completed" ? "desc" : "asc" }],
      include: {
        promotion: true,
        fights: {
          include: {
            fighterA: true,
            fighterB: true,
            predictionSnapshot: true
          }
        }
      },
      skip: (page - 1) * perPage,
      take: perPage
    }),
    prisma.promotion.findMany({
      where: {
        slug: "ufc"
      },
      orderBy: { shortName: "asc" },
      select: { slug: true, shortName: true, name: true }
    })
  ]);

  const totalPages = Math.max(1, Math.ceil(totalCount / perPage));
  const orderedEvents = events.map((event) => ({
    ...event,
    fights: sortFightsForCard(event.fights).slice(0, 5)
  }));

  return {
    events: orderedEvents,
    totalCount,
    page: Math.min(page, totalPages),
    totalPages,
    filters: {
      promotion: promotionSlug,
      status: normalizedStatus ?? ""
    },
    options: {
      promotions,
      statuses: ["upcoming", "live", "completed"] as const
    }
  };
});

// Хаб /events без фильтров — расписание (lib/event-schedule.ts): все предстоящие и
// идущие турниры от ближайшего и три последних прошедших для блока результатов
// (без Contender Series — как в верхних блоках /results).
// Пагинация по всем статусам ставила после предстоящих турниры апреля.
const RECENT_RESULTS_ON_SCHEDULE = 3;
// DWCS идёт по вторникам между турнирами, поэтому берём с запасом и отсеиваем.
const RECENT_RESULTS_SCAN = 8;

export const getScheduleHubData = cache(async function getScheduleHubData() {
  const include = {
    promotion: true,
    fights: { include: { fighterA: true, fighterB: true, predictionSnapshot: true } }
  } as const;
  const [upcoming, recent] = await Promise.all([
    prisma.event.findMany({
      where: { promotion: { slug: "ufc" }, status: { in: ["upcoming", "live"] } },
      orderBy: { date: "asc" },
      include
    }),
    prisma.event.findMany({
      where: { promotion: { slug: "ufc" }, status: "completed" },
      orderBy: { date: "desc" },
      take: RECENT_RESULTS_SCAN,
      include
    })
  ]);
  return {
    upcoming,
    recent: recent.filter((event) => !isContenderSeries(event.name)).slice(0, RECENT_RESULTS_ON_SCHEDULE)
  };
});

// Хаб /results (lib/event-results.ts): все прошедшие и идущие турниры UFC с
// итогами боёв и пиками модели. Турнир «live» нужен, чтобы в ночь турнира
// результаты появлялись по мере боёв.
export const getResultsHubData = cache(async function getResultsHubData() {
  const fighter = { select: { id: true, slug: true, name: true, nameRu: true } };
  return prisma.event.findMany({
    where: { promotion: { slug: "ufc" }, status: { in: ["completed", "live"] } },
    orderBy: { date: "desc" },
    select: {
      slug: true,
      name: true,
      date: true,
      status: true,
      updatedAt: true,
      fights: {
        select: {
          id: true,
          slug: true,
          stage: true,
          boutOrder: true,
          isMainEvent: true,
          createdAt: true,
          weightClass: true,
          status: true,
          resultType: true,
          winnerFighterId: true,
          method: true,
          resultRound: true,
          resultTime: true,
          fighterAId: true,
          fighterBId: true,
          fighterA: fighter,
          fighterB: fighter,
          predictionSnapshot: { select: { aiPickFighterId: true, percentA: true, percentB: true } }
        }
      }
    }
  });
});

export const getEventPageData = cache(async function getEventPageData(slug: string) {
  const event = await prisma.event.findUnique({
    where: { slug },
    include: {
      promotion: true,
      fights: {
        include: {
          fighterA: true,
          fighterB: true,
          predictionSnapshot: true
        }
      }
    }
  });

  if (!event) {
    return null;
  }

  const relatedArticles = await prisma.article.findMany({
    where: { eventId: event.id, status: "published", ...buildPublicArticleImageWhere() },
    orderBy: { publishedAt: "desc" },
    take: 60
  });

  return {
    event: {
      ...event,
      fights: sortFightsForCard(event.fights)
    },
    relatedArticles: relatedArticles.filter((article) => hasRenderablePublicArticleImage(article.coverImageUrl)).slice(0, 30)
  };
});

export const getPredictionsPageData = cache(async function getPredictionsPageData() {
  const events = await prisma.event.findMany({
    where: {
      status: {
        in: ["upcoming", "live"]
      }
    },
    orderBy: [{ status: "asc" }, { date: "asc" }],
    include: {
      promotion: true,
      fights: {
        include: {
          predictionSnapshot: true,
          fighterA: {
            include: {
              promotion: true
            }
          },
          fighterB: {
            include: {
              promotion: true
            }
          }
        }
      }
    }
  });

  return events.map((event) => ({
    ...event,
    fights: sortFightsForCard(event.fights)
  }));
});

// Сводка точности по завершённым боям со снапшотами: пик = боец с большим
// процентом, судим только чистые победы (win + winnerFighterId).
export const getPredictionAccuracy = cache(async function getPredictionAccuracy(lastEvents = 5) {
  const completedEvents = await prisma.event.findMany({
    where: {
      status: "completed",
      date: predictionStatsDateFilter(),
      fights: {
        some: {
          status: "completed",
          predictionSnapshot: { isNot: null }
        }
      }
    },
    orderBy: { date: "desc" },
    take: lastEvents,
    select: {
      id: true,
      slug: true,
      name: true,
      date: true,
      fights: {
        where: {
          status: "completed",
          predictionSnapshot: { isNot: null }
        },
        select: {
          fighterAId: true,
          fighterBId: true,
          winnerFighterId: true,
          resultType: true,
          status: true,
          predictionSnapshot: {
            select: { percentA: true, percentB: true, aiPickFighterId: true, oddsAAtPick: true, oddsBAtPick: true, aiPickGeneratedAt: true, aiWinChanceA: true }
          }
        }
      }
    }
  });

  const favorite = { correct: 0, judged: 0 };
  const model = { correct: 0, judged: 0 };
  const favoriteRoi = emptyRoiBucket();
  const modelRoi = emptyRoiBucket();
  const valueRoi = emptyRoiBucket();
  // Разбивка по турнирам для графика на странице прогнозов.
  const perEvent: Array<{
    slug: string;
    name: string;
    date: Date;
    model: { correct: number; judged: number };
    favorite: { correct: number; judged: number };
  }> = [];

  for (const event of completedEvents) {
    const eventTally = {
      slug: event.slug,
      name: event.name,
      date: event.date,
      model: { correct: 0, judged: 0 },
      favorite: { correct: 0, judged: 0 }
    };
    perEvent.push(eventTally);

    for (const fight of event.fights) {
      const snapshot = fight.predictionSnapshot;
      if (!snapshot || !fight.fighterAId || !fight.fighterBId) {
        continue;
      }

      const favoriteVerdict = resolvePredictionVerdict({
        percentA: snapshot.percentA,
        percentB: snapshot.percentB,
        fighterAId: fight.fighterAId,
        fighterBId: fight.fighterBId,
        status: fight.status,
        resultType: fight.resultType,
        winnerFighterId: fight.winnerFighterId
      });
      if (favoriteVerdict === "correct") {
        favorite.correct += 1;
        favorite.judged += 1;
        eventTally.favorite.correct += 1;
        eventTally.favorite.judged += 1;
      } else if (favoriteVerdict === "wrong") {
        favorite.judged += 1;
        eventTally.favorite.judged += 1;
      }

      const modelVerdict = resolveAiPickVerdict({
        aiPickFighterId: snapshot.aiPickFighterId,
        status: fight.status,
        resultType: fight.resultType,
        winnerFighterId: fight.winnerFighterId
      });
      if (modelVerdict === "correct") {
        model.correct += 1;
        model.judged += 1;
        eventTally.model.correct += 1;
        eventTally.model.judged += 1;
      } else if (modelVerdict === "wrong") {
        model.judged += 1;
        eventTally.model.judged += 1;
      }

      const pickOdds =
        snapshot.aiPickFighterId === fight.fighterAId
          ? snapshot.oddsAAtPick
          : snapshot.aiPickFighterId === fight.fighterBId
            ? snapshot.oddsBAtPick
            : null;
      addToRoiBucket(modelRoi, resolvePickRoiUnits(modelVerdict, pickOdds));

      const favoriteOdds =
        snapshot.percentA === snapshot.percentB
          ? null
          : snapshot.percentA > snapshot.percentB
            ? snapshot.oddsAAtPick
            : snapshot.oddsBAtPick;
      addToRoiBucket(favoriteRoi, resolvePickRoiUnits(favoriteVerdict, favoriteOdds));

      const valuePick = resolveValuePick({ ...snapshot, fighterAId: fight.fighterAId, fighterBId: fight.fighterBId });
      addToRoiBucket(valueRoi, resolveValueUnits(valuePick, fight));
    }
  }

  const withPercent = (bucket: { correct: number; judged: number }) => ({
    ...bucket,
    percent: bucket.judged > 0 ? Math.round((bucket.correct / bucket.judged) * 100) : null
  });

  return {
    eventsCount: completedEvents.length,
    // От старого турнира к новому — так столбики читаются слева направо.
    events: perEvent
      .map((event) => ({ ...event, model: withPercent(event.model), favorite: withPercent(event.favorite) }))
      .reverse(),
    favorite: withPercent(favorite),
    model: withPercent(model),
    modelRoi: { ...modelRoi, percent: roiPercent(modelRoi) },
    favoriteRoi: { ...favoriteRoi, percent: roiPercent(favoriteRoi) },
    valueRoi: { ...valueRoi, percent: roiPercent(valueRoi) }
  };
});

// Событие «турнирной ночи» для live-баннера на главной: окно то же, что у
// event-night workflow, поэтому баннер живёт ровно пока идут синк и ревалидация.
export const getEventNightEvent = cache(async function getEventNightEvent() {
  const now = new Date();
  const { minDate, maxDate } = eventNightWindowBounds(now);

  // Диапазон по date — только грубый отбор кандидатов; точное окно зависит от
  // времён сегментов карда, поэтому фильтруем в коде.
  const candidates = await prisma.event.findMany({
    where: {
      status: { in: ["upcoming", "live"] },
      date: { gte: minDate, lte: maxDate }
    },
    orderBy: { date: "asc" },
    select: {
      slug: true,
      name: true,
      date: true,
      earlyPrelimsAt: true,
      prelimsAt: true,
      mainCardAt: true
    }
  });

  return candidates.find((event) => isWithinEventNightWindow(event, now)) ?? null;
});

export const getPredictionAccuracyHistory = cache(async function getPredictionAccuracyHistory() {
  const completedEvents = await prisma.event.findMany({
    where: {
      status: "completed",
      date: predictionStatsDateFilter(),
      fights: {
        some: {
          status: "completed",
          predictionSnapshot: { isNot: null }
        }
      }
    },
    orderBy: { date: "desc" },
    select: {
      id: true,
      slug: true,
      name: true,
      date: true,
      fights: {
        where: {
          status: "completed",
          predictionSnapshot: { isNot: null }
        },
        select: {
          id: true,
          slug: true,
          stage: true,
          boutOrder: true,
          isMainEvent: true,
          createdAt: true,
          fighterAId: true,
          fighterBId: true,
          winnerFighterId: true,
          resultType: true,
          status: true,
          fighterA: { select: { id: true, name: true, nameRu: true } },
          fighterB: { select: { id: true, name: true, nameRu: true } },
          predictionSnapshot: {
            select: { percentA: true, percentB: true, aiPickFighterId: true, oddsAAtPick: true, oddsBAtPick: true, aiPickGeneratedAt: true, aiWinChanceA: true }
          }
        }
      }
    }
  });

  return completedEvents
    .map((event) => {
      const favorite = { correct: 0, judged: 0 };
      const model = { correct: 0, judged: 0 };
      const favoriteRoi = emptyRoiBucket();
      const modelRoi = emptyRoiBucket();
      const valueRoi = emptyRoiBucket();

      const fights = sortFightsForCard(event.fights)
        .map((fight) => {
          const snapshot = fight.predictionSnapshot;
          if (!snapshot || !fight.fighterAId || !fight.fighterBId) {
            return null;
          }

          const favoriteVerdict = resolvePredictionVerdict({
            percentA: snapshot.percentA,
            percentB: snapshot.percentB,
            fighterAId: fight.fighterAId,
            fighterBId: fight.fighterBId,
            status: fight.status,
            resultType: fight.resultType,
            winnerFighterId: fight.winnerFighterId
          });
          if (favoriteVerdict === "correct") {
            favorite.correct += 1;
            favorite.judged += 1;
          } else if (favoriteVerdict === "wrong") {
            favorite.judged += 1;
          }

          const modelVerdict = resolveAiPickVerdict({
            aiPickFighterId: snapshot.aiPickFighterId,
            status: fight.status,
            resultType: fight.resultType,
            winnerFighterId: fight.winnerFighterId
          });
          if (modelVerdict === "correct") {
            model.correct += 1;
            model.judged += 1;
          } else if (modelVerdict === "wrong") {
            model.judged += 1;
          }

          const favoriteFighterId =
            snapshot.percentA === snapshot.percentB
              ? null
              : snapshot.percentA > snapshot.percentB
                ? fight.fighterAId
                : fight.fighterBId;
          const pickFighter =
            snapshot.aiPickFighterId === fight.fighterAId
              ? fight.fighterA
              : snapshot.aiPickFighterId === fight.fighterBId
                ? fight.fighterB
                : null;
          const winnerFighter =
            fight.winnerFighterId === fight.fighterAId
              ? fight.fighterA
              : fight.winnerFighterId === fight.fighterBId
                ? fight.fighterB
                : null;

          const pickOdds =
            snapshot.aiPickFighterId === fight.fighterAId
              ? snapshot.oddsAAtPick
              : snapshot.aiPickFighterId === fight.fighterBId
                ? snapshot.oddsBAtPick
                : null;
          const pickUnits = resolvePickRoiUnits(modelVerdict, pickOdds);
          addToRoiBucket(modelRoi, pickUnits);

          const favoriteOdds =
            favoriteFighterId === fight.fighterAId
              ? snapshot.oddsAAtPick
              : favoriteFighterId === fight.fighterBId
                ? snapshot.oddsBAtPick
                : null;
          const favoriteUnits = resolvePickRoiUnits(favoriteVerdict, favoriteOdds);
          addToRoiBucket(favoriteRoi, favoriteUnits);

          const valuePick = resolveValuePick({ ...snapshot, fighterAId: fight.fighterAId, fighterBId: fight.fighterBId });
          const valueUnits = resolveValueUnits(valuePick, fight);
          addToRoiBucket(valueRoi, valueUnits);

          return {
            id: fight.id,
            slug: fight.slug,
            fighterA: fight.fighterA,
            fighterB: fight.fighterB,
            percentA: snapshot.percentA,
            percentB: snapshot.percentB,
            pickFighter,
            pickAgainstOdds: Boolean(
              snapshot.aiPickFighterId && favoriteFighterId && snapshot.aiPickFighterId !== favoriteFighterId
            ),
            pickOdds,
            pickUnits,
            favoriteUnits,
            valuePick: valuePick
              ? {
                  fighter: valuePick.side === "A" ? fight.fighterA : fight.fighterB,
                  odds: valuePick.odds,
                  modelChance: valuePick.modelChance,
                  edge: valuePick.edge
                }
              : null,
            valueUnits,
            lockedBeforeEvent: Boolean(snapshot.aiPickGeneratedAt && snapshot.aiPickGeneratedAt < event.date),
            winnerFighter,
            resultType: fight.resultType,
            favoriteVerdict,
            modelVerdict
          };
        })
        .filter((fight): fight is NonNullable<typeof fight> => fight !== null);

      return {
        id: event.id,
        slug: event.slug,
        name: event.name,
        date: event.date,
        fights,
        favorite,
        model,
        modelRoi: { ...modelRoi, percent: roiPercent(modelRoi) },
        favoriteRoi: { ...favoriteRoi, percent: roiPercent(favoriteRoi) },
        valueRoi: { ...valueRoi, percent: roiPercent(valueRoi) }
      };
    })
    .filter((event) => event.fights.length > 0);
});

export const getPredictionPageParams = cache(async function getPredictionPageParams() {
  return prisma.fightPredictionSnapshot.findMany({
    select: {
      fightId: true,
      fight: {
        select: {
          slug: true,
          event: {
            select: {
              slug: true
            }
          }
        }
      }
    },
    orderBy: { updatedAt: "desc" }
  });
});

// Прогноз живёт только пока у боя есть снимок: после турнира снимок удаляется, и
// страница пропадает. Отдавать 404 по адресу, который был в выдаче, дорого —
// сам бой остаётся описан на странице события, туда и уводим. Проверяем, что бой
// действительно принадлежит этому событию, иначе опечатка в URL получила бы
// редирект вместо честного 404.
export const getPredictionFallbackEventSlug = cache(async function getPredictionFallbackEventSlug(
  eventSlug: string,
  fightSlug: string
) {
  const fight = await prisma.fight.findUnique({
    where: { slug: fightSlug },
    select: { event: { select: { slug: true } } }
  });

  return fight?.event.slug === eventSlug ? eventSlug : null;
});

export const getFightPredictionPageData = cache(async function getFightPredictionPageData(eventSlug: string, fightSlug: string) {
  const fight = await prisma.fight.findUnique({
    where: { slug: fightSlug },
    include: {
      predictionSnapshot: true,
      event: {
        include: {
          promotion: true
        }
      },
      fighterA: {
        include: {
          promotion: true
        }
      },
      fighterB: {
        include: {
          promotion: true
        }
      }
    }
  });

  if (!fight || fight.event.slug !== eventSlug || !fight.predictionSnapshot) {
    return null;
  }

  // Остальные бои турнира со страницей прогноза — для блока «Другие прогнозы
  // на кард» (lib/card-predictions.ts).
  const cardFights = await prisma.fight.findMany({
    where: { eventId: fight.eventId, id: { not: fight.id }, slug: { not: null }, predictionSnapshot: { isNot: null } },
    select: {
      id: true,
      slug: true,
      stage: true,
      boutOrder: true,
      isMainEvent: true,
      createdAt: true,
      weightClass: true,
      status: true,
      resultType: true,
      winnerFighterId: true,
      fighterAId: true,
      fighterBId: true,
      fighterA: { select: { id: true, slug: true, name: true, nameRu: true } },
      fighterB: { select: { id: true, slug: true, name: true, nameRu: true } },
      predictionSnapshot: { select: { aiPickFighterId: true, aiWinChanceA: true, percentA: true, percentB: true } }
    }
  });

  const relatedArticles = await prisma.article.findMany({
    where: {
      status: "published",
      ...buildPublicArticleImageWhere(),
      OR: [
        { eventId: fight.eventId },
        {
          fighterMap: {
            some: {
              fighterId: {
                in: [fight.fighterAId, fight.fighterBId]
              }
            }
          }
        }
      ]
    },
    orderBy: { publishedAt: "desc" },
    take: 12
  });

  const relatedPredictionArticles = await prisma.article.findMany({
    where: {
      status: "published",
      category: "analysis",
      ...buildPublicArticleImageWhere(),
      OR: [
        { eventId: fight.eventId },
        {
          fighterMap: {
            some: {
              fighterId: {
                in: [fight.fighterAId, fight.fighterBId]
              }
            }
          }
        }
      ]
    },
    orderBy: { publishedAt: "desc" },
    take: 12
  });

  const fightPredictionArticle = await prisma.article.findFirst({
    where: {
      status: "published",
      category: "analysis",
      eventId: fight.eventId,
      ...buildPublicArticleImageWhere(),
      AND: [
        {
          fighterMap: {
            some: { fighterId: fight.fighterAId }
          }
        },
        {
          fighterMap: {
            some: { fighterId: fight.fighterBId }
          }
        }
      ]
    },
    include: {
      sections: {
        orderBy: { sortOrder: "asc" }
      }
    },
    orderBy: { publishedAt: "desc" }
  });

  return {
    fight,
    snapshot: fight.predictionSnapshot,
    relatedArticles: relatedArticles.filter((article) => hasRenderablePublicArticleImage(article.coverImageUrl)).slice(0, 4),
    relatedPredictionArticles: relatedPredictionArticles
      .filter((article) => hasRenderablePublicArticleImage(article.coverImageUrl))
      .slice(0, 4),
    fightPredictionArticle,
    cardFights
  };
});

// Бои бойцов из статьи, у которых есть снапшот прогноза: предстоящие и
// завершённые за последние две недели. Ранжирует lib/article-fights.ts.
export const getPredictionFightsForFighters = cache(async function getPredictionFightsForFighters(fighterIds: string[]) {
  if (fighterIds.length === 0) {
    return [];
  }
  const since = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);

  return prisma.fight.findMany({
    where: {
      OR: [{ fighterAId: { in: fighterIds } }, { fighterBId: { in: fighterIds } }],
      slug: { not: null },
      predictionSnapshot: { isNot: null },
      event: { date: { gte: since } }
    },
    orderBy: { event: { date: "asc" } },
    take: 40,
    select: {
      id: true,
      slug: true,
      status: true,
      fighterAId: true,
      fighterBId: true,
      winnerFighterId: true,
      event: { select: { slug: true, name: true, date: true } },
      fighterA: { select: { id: true, slug: true, name: true, nameRu: true } },
      fighterB: { select: { id: true, slug: true, name: true, nameRu: true } },
      predictionSnapshot: { select: { percentA: true, percentB: true, aiPickFighterId: true } }
    }
  });
});

// Старый адрес турнира после переименования: алиас из базы, затем расширение
// старого слага («ufc-330» → «ufc-330-makhachev-…», «…-horiguchi» → «…-2»),
// затем номер турнира. Возвращает актуальный слаг или null.
export const resolveEventSlugRedirect = cache(async function resolveEventSlugRedirect(slug: string): Promise<string | null> {
  const alias = await prisma.eventSlugAlias.findUnique({ where: { slug }, select: { event: { select: { slug: true } } } });
  if (alias?.event.slug && alias.event.slug !== slug) {
    return alias.event.slug;
  }

  for (const prefix of eventSlugPrefixCandidates(slug)) {
    const matches = await prisma.event.findMany({
      where: { slug: { startsWith: prefix } },
      select: { slug: true },
      take: 2
    });
    if (matches.length === 1 && matches[0]?.slug && matches[0].slug !== slug) {
      return matches[0].slug;
    }
  }

  return null;
});

// Старый адрес прогноза: актуальный турнир (по алиасу или префиксу) и в нём бой
// с тем же составом по токенам слага. Если бой не нашёлся — страница турнира.
export const resolvePredictionRedirect = cache(async function resolvePredictionRedirect(
  eventSlug: string,
  fightSlug: string
): Promise<{ eventSlug: string; fightSlug: string | null } | null> {
  const exact = await prisma.event.findUnique({ where: { slug: eventSlug }, select: { slug: true } });
  const targetEventSlug = exact?.slug ?? (await resolveEventSlugRedirect(eventSlug));
  if (!targetEventSlug) {
    // Турнир не нашёлся, но сам бой мог переехать в другой турнир (перенос карда).
    const fight = await prisma.fight.findUnique({
      where: { slug: fightSlug },
      select: { slug: true, event: { select: { slug: true } }, predictionSnapshot: { select: { fightId: true } } }
    });
    return fight ? { eventSlug: fight.event.slug, fightSlug: fight.predictionSnapshot ? fight.slug : null } : null;
  }

  const fights = await prisma.fight.findMany({
    where: { event: { slug: targetEventSlug }, slug: { not: null }, predictionSnapshot: { isNot: null } },
    select: { slug: true }
  });
  const candidateSlugs = fights.map((fight) => fight.slug).filter((slug): slug is string => Boolean(slug));
  const matched = pickFightSlugByTokens(fightSlug, candidateSlugs);
  if (matched === fightSlug && targetEventSlug === eventSlug) {
    return null; // адрес и так актуален, значит страницы нет по другой причине
  }
  return { eventSlug: targetEventSlug, fightSlug: matched };
});
