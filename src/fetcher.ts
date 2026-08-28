import axios, { AxiosResponse } from 'axios';
import * as dotenv from 'dotenv';
import moment from 'moment';
import { Query, UserDetails, Week, ContributionDay, ResponseOfApi } from './interfaces/interface';

dotenv.config();

export class Fetcher {
    private readonly username: string;
    constructor(username: string) {
        this.username = username;
    }

    private getGraphQLQuery(from: string, to: string) {
        return {
            query: `
              query userInfo($LOGIN: String!, $FROM: DateTime!, $TO: DateTime!) {
                user(login: $LOGIN) {
                  name
                  contributionsCollection(from: $FROM, to: $TO) {
                    contributionCalendar {
                      weeks {
                        contributionDays {
                          contributionCount
                          date
                        }
                      }
                    }
                  }
                }
              }
            `,
            variables: {
                LOGIN: this.username,
                FROM: from,
                TO: to,
            },
        };
    }

    private async fetch(graphQLQuery: Query): Promise<AxiosResponse<ResponseOfApi>> {
        return axios({
            url: 'https://api.github.com/graphql',
            method: 'POST',
            headers: {
                Authorization: `bearer ${process.env.TOKEN}`,
            },
            data: graphQLQuery,
        });
    }

    public async fetchContributions(
        days: number,
        customFromDate?: string,
        customToDate?: string,
    ): Promise<UserDetails | string> {
        // The GraphQL API needs a token. Without one, fall back to the public
        // contributions calendar so the service works with no secret at all.
        if (!process.env.TOKEN) {
            return this.fetchPublicContributions(days, customFromDate, customToDate);
        }

        let from = '',
            to = '';
        if (customFromDate && customToDate) {
            from = moment(customFromDate).utc().toISOString(true);
            to = moment(customToDate).utc().toISOString(true);
        } else {
            const now = moment();
            from = moment(now).subtract(days, 'days').utc().toISOString();
            // also include the next day in case our server is behind in time with respect to GitHub
            to = moment(now).add(1, 'days').utc().toISOString();
        }

        try {
            const apiResponse = await this.fetch(this.getGraphQLQuery(from, to));

            if (apiResponse.data.errors) {
                console.error('API Error: ', apiResponse.data.errors);
                if (apiResponse.data.errors[0].type === 'RATE_LIMITED') {
                    console.log('GraphQL Error: API rate limit exceeded');
                    return '💥 API rate limit exceeded. Please deploy your own instance.';
                } else {
                    return `Can't fetch any contribution. Please check your username 😬`;
                }
            } else if (apiResponse.data.data) {
                if (apiResponse.data.data.user === null)
                    return `Can't fetch any contribution. Please check your username 😬`;
                else {
                    const userData: UserDetails = {
                        contributions: [],
                        name: apiResponse.data.data.user.name,
                    };
                    //filtering the week data from API response
                    const weeks =
                        apiResponse.data.data.user.contributionsCollection.contributionCalendar
                            .weeks;
                    // get day-contribution data
                    weeks.map((week: Week) =>
                        week.contributionDays.map((contributionDay: ContributionDay) => {
                            contributionDay.date = moment(contributionDay.date, moment.ISO_8601)
                                .date()
                                .toString();
                            userData.contributions.push(contributionDay);
                        }),
                    );

                    // if 32nd entry is 0 means:
                    // either the day hasn't really started
                    // or the user hasn't contributed today
                    const length = userData.contributions.length;
                    if (!(customFromDate && customToDate)) {
                        if (userData.contributions[length - 1].contributionCount === 0) {
                            userData.contributions.pop();
                        }
                        const extra = userData.contributions.length - days;
                        userData.contributions.splice(0, extra);
                    }
                    return userData;
                }
            } else {
                console.error('Unexpected API response structure');
                throw new Error('Unexpected API response structure');
            }
        } catch (error) {
            console.log('error: ', error);
            return `Can't fetch any contribution. Please check your username 😬`;
        }
    }
    private async fetchPublicContributions(
        days: number,
        customFromDate?: string,
        customToDate?: string,
    ): Promise<UserDetails | string> {
        try {
            const response = await axios.get<string>(
                `https://github.com/users/${encodeURIComponent(this.username)}/contributions`,
                {
                    responseType: 'text',
                    headers: { 'User-Agent': 'github-readme-activity-graph' },
                },
            );

            const calendar = Fetcher.parseCalendarHtml(response.data);
            if (calendar.length === 0) {
                return `Can't fetch any contribution. Please check your username \u{1F62C}`;
            }

            const today = moment().format('YYYY-MM-DD');
            const selected =
                customFromDate && customToDate
                    ? calendar.filter(
                          (day) =>
                              day.date >= moment(customFromDate).format('YYYY-MM-DD') &&
                              day.date <= moment(customToDate).format('YYYY-MM-DD'),
                      )
                    : calendar.filter((day) => day.date <= today).slice(-days);

            return {
                name: this.username,
                contributions: selected.map((day) => ({
                    contributionCount: day.contributionCount,
                    date: moment(day.date, moment.ISO_8601).date().toString(),
                })),
            };
        } catch (error) {
            console.log('error: ', error);
            return `Can't fetch any contribution. Please check your username \u{1F62C}`;
        }
    }

    private static parseCalendarHtml(html: string): Array<ContributionDay & { date: string }> {
        // Exact per-day counts live in the tooltip text, not on the cell itself;
        // the cell only carries a 0-4 intensity level.
        const countById = new Map<string, number>();
        const tooltip =
            /<tool-tip\b[^>]*\bfor="(contribution-day-component-[\w-]+)"[^>]*>([^<]*)<\/tool-tip>/g;
        for (let match = tooltip.exec(html); match !== null; match = tooltip.exec(html)) {
            const leading = /^(\d+)\s+contribution/.exec(match[2].trim());
            countById.set(match[1], leading ? parseInt(leading[1], 10) : 0);
        }

        const calendar: Array<ContributionDay & { date: string }> = [];
        const cell = /<td\b[^>]*\bdata-date="(\d{4}-\d{2}-\d{2})"[^>]*>/g;
        for (let match = cell.exec(html); match !== null; match = cell.exec(html)) {
            const id = /\bid="(contribution-day-component-[\w-]+)"/.exec(match[0]);
            const count = id ? countById.get(id[1]) : undefined;
            calendar.push({ date: match[1], contributionCount: count === undefined ? 0 : count });
        }

        return calendar.sort((a, b) => a.date.localeCompare(b.date));
    }
}
