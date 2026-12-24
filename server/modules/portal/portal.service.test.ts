import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../../infra/db", () => ({ db: {}, pool: {} }));

const mockData = vi.hoisted(() => ({
  getEmployee: vi.fn(),
  getShiftsByEmployeeAndDateRange: vi.fn(),
  getDispatchShiftsByLinkedEmployee: vi.fn(),
  getVenue: vi.fn(),
  getShiftsByVenueAndDate: vi.fn(),
  getDispatchShifts: vi.fn(),
}));

vi.mock("../dispatch/dispatch.repository", () => ({ dispatchRepository: mockData }));
vi.mock("../employee/employee.repository", () => ({ employeeRepository: mockData }));
vi.mock("../shift/shift.repository", () => ({ shiftRepository: mockData }));
vi.mock("../venue/venue.repository", () => ({ venueRepository: mockData }));

import { portalService } from "./portal.service";
import { guidelineService } from "../guideline/guideline.service";
import { onboardingRepository } from "../guideline/onboarding.repository";

const employee = {
  id: 1,
  name: "本人",
  employeeCode: "E001",
  lineId: "U1234567890abcdef1234567890abcdef",
  phone: "0900000000",
  status: "active",
  role: "救生",
};

const coworker = {
  id: 2,
  name: "同事",
  employeeCode: "E002",
  lineId: "Uabcdefabcdefabcdefabcdefabcdefab",
  phone: "0911111111",
  status: "active",
  role: "救生",
};

const venue = {
  id: 5,
  name: "測試館",
  shortName: "測試",
  regionId: 1,
};

const myShift = {
  id: 10,
  employeeId: 1,
  venueId: 5,
  date: "2026-07-04",
  startTime: "09:00",
  endTime: "18:00",
  role: "救生",
  notes: null,
  status: "active",
};

describe("portalService.computeWorkmates shift review", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(mockData.getEmployee).mockImplementation(async (id: number) => {
      if (id === 1) return employee as any;
      if (id === 2) return coworker as any;
      return undefined;
    });
    vi.mocked(mockData.getVenue).mockResolvedValue(venue as any);
    vi.mocked(mockData.getShiftsByEmployeeAndDateRange).mockResolvedValue([myShift as any]);
    vi.mocked(mockData.getDispatchShiftsByLinkedEmployee).mockResolvedValue([]);
  });

  it("returns only coworkers with reviewable active work shifts", async () => {
    vi.mocked(mockData.getShiftsByVenueAndDate).mockResolvedValue([
      myShift,
      {
        ...myShift,
        id: 11,
        employeeId: 2,
        startTime: "09:00",
        endTime: "18:00",
        role: "救生",
      },
      {
        ...myShift,
        id: 12,
        employeeId: 3,
        startTime: "09:00",
        endTime: "18:00",
        role: "休假",
      },
    ] as any);
    vi.mocked(mockData.getDispatchShifts).mockResolvedValue([
      {
        id: 20,
        regionId: 1,
        venueId: 5,
        date: "2026-07-04",
        startTime: "09:00",
        endTime: "18:00",
        dispatchName: "取消派遣",
        role: "救生",
        status: "cancelled",
        linkedEmployeeId: null,
      },
    ] as any);

    const result = await portalService.computeWorkmates(1, "2026-07-04");

    expect(result.myShift?.id).toBe(10);
    expect(result.coworkers).toHaveLength(1);
    expect(result.coworkers[0]).toMatchObject({ employeeId: 2, name: "同事" });
  });

  it("returns no shift when the employee only has a leave row", async () => {
    vi.mocked(mockData.getShiftsByEmployeeAndDateRange).mockResolvedValue([
      { ...myShift, role: "休假", startTime: "00:00", endTime: "00:00" },
    ] as any);
    vi.mocked(mockData.getShiftsByVenueAndDate).mockResolvedValue([]);
    vi.mocked(mockData.getDispatchShifts).mockResolvedValue([]);

    const result = await portalService.computeWorkmates(1, "2026-07-04");

    expect(result.myShift).toBeNull();
    expect(result.coworkers).toEqual([]);
    expect(result.message).toBe("當日無排班");
  });
});

describe("新人流程類別", () => {
  const card = (id: number, category: string) => ({ id, category, title: `虛構${id}`, isActive: true, venueId: null, yearMonth: null, imageUrl: null, imageUrls: null, updatedAt: new Date("2026-01-01T00:00:00Z") });
  const all = [card(1, "confidentiality"), card(2, "onboarding")];

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.mocked(mockData.getShiftsByEmployeeAndDateRange).mockResolvedValue([]);
    vi.spyOn(guidelineService, "getGuidelines").mockResolvedValue(all as any);
    vi.spyOn(onboardingRepository, "activeGuidelines").mockResolvedValue(all as any);
    vi.spyOn(guidelineService, "get").mockImplementation(async (id: number) => all.find((g) => g.id === id) as any);
  });

  it("打卡前的守則確認不出現新人流程", async () => {
    vi.spyOn(guidelineService, "getGuidelineAcksByEmployee").mockResolvedValue([]);
    const result = await portalService.guidelinesCheck(1);
    expect(result.items.map((i) => i.id)).toEqual([1]);
  });

  it("員工讀得到新人流程的圖片內容", async () => {
    await expect(portalService.getGuideline(2, 1)).resolves.toMatchObject({ id: 2 });
  });

  it("新人流程簽過就不重寫，即使是很久以前簽的", async () => {
    const old = new Date("2025-01-10T00:00:00Z");
    vi.spyOn(guidelineService, "getGuidelineAcksByEmployee").mockResolvedValue([
      { id: 1, guidelineId: 1, employeeId: 1, acknowledgedAt: old },
      { id: 2, guidelineId: 2, employeeId: 1, acknowledgedAt: old },
    ]);
    const create = vi.spyOn(guidelineService, "createGuidelineAck").mockResolvedValue({} as any);
    await expect(portalService.acknowledgeAll(1, [1, 2])).resolves.toMatchObject({ acknowledged: 1 });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({ guidelineId: 1, employeeId: 1 });
  });
});
