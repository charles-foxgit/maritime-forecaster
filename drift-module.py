import numpy as np
import matplotlib.pyplot as plt
from matplotlib.widgets import Button
import tkinter as tk
from tkinter import ttk

# ==============================
# OBJECT DATABASE (Realistic SAR-style coefficients)
# ==============================

OBJECTS = {
    "Person in Water (PIW)": {"Cd": 0.012, "Cc": 0.004},
    "Kayak": {"Cd": 0.03, "Cc": 0.01},
    "Small Open Boat": {"Cd": 0.045, "Cc": 0.015},
    "Capsized Vessel": {"Cd": 0.02, "Cc": 0.02},
    "Debris (Low Profile)": {"Cd": 0.015, "Cc": 0.006},
    "Container / High Freeboard": {"Cd": 0.06, "Cc": 0.02},
}

# ==============================
# ENVIRONMENT (Time-varying)
# ==============================


def wind_field(t):
    # Example: oscillating wind (you can replace with real data)
    speed = 8 + 2 * np.sin(t / 6)
    direction_from = 270 + 20 * np.sin(t / 12)
    return speed, direction_from


def current_field(t):
    speed = 0.5 + 0.1 * np.cos(t / 8)
    direction_to = 90 + 10 * np.sin(t / 10)
    return speed, direction_to


# ==============================
# VECTOR FUNCTIONS
# ==============================


def to_vector(speed, direction_deg):
    rad = np.radians(direction_deg)
    return np.array([speed * np.sin(rad), speed * np.cos(rad)])


def wind_to_dir(direction_from):
    return (direction_from + 180) % 360


def rotate(vec, deg):
    rad = np.radians(deg)
    R = np.array([[np.cos(rad), -np.sin(rad)], [np.sin(rad), np.cos(rad)]])
    return R @ vec


# ==============================
# SIMULATION
# ==============================


def run_sim(start, obj, hours=24, particles=300):
    Cd = OBJECTS[obj]["Cd"]
    Cc = OBJECTS[obj]["Cc"]

    dt = 3600
    traj = np.zeros((particles, hours, 2))

    for p in range(particles):
        pos = np.array(start)

        for t in range(hours):
            ws, wd_from = wind_field(t)
            cs, cd_to = current_field(t)

            wd_to = wind_to_dir(wd_from)

            wind_vec = to_vector(ws * (1 + np.random.normal(0, 0.1)), wd_to)
            current_vec = to_vector(cs * 0.9, cd_to)

            downwind = Cd * wind_vec
            crosswind = Cc * rotate(wind_vec, 90 * np.random.choice([-1, 1]))
            stokes = 0.02 * wind_vec
            noise = np.random.normal(0, 0.2, 2)

            total = current_vec + downwind + crosswind + stokes + noise

            pos = pos + total * dt
            traj[p, t] = pos

    return traj


# ==============================
# HEATMAP GENERATION
# ==============================


def plot_heatmap(traj):
    x = traj[:, :, -2].flatten()
    y = traj[:, :, -1].flatten()

    heatmap, xedges, yedges = np.histogram2d(x, y, bins=60)
    extent = [xedges[0], xedges[-1], yedges[0], yedges[-1]]

    plt.imshow(heatmap.T, extent=extent, origin="lower", aspect="auto", alpha=0.6)


# ==============================
# GUI + INTERACTION
# ==============================


class DriftApp:
    def __init__(self):
        self.root = tk.Tk()
        self.root.title("SAR Drift Simulator")

        self.selected_object = tk.StringVar(value=list(OBJECTS.keys())[0])

        dropdown = ttk.Combobox(self.root, textvariable=self.selected_object)
        dropdown["values"] = list(OBJECTS.keys())
        dropdown.pack()

        label = tk.Label(self.root, text="Click on plot to drop object")
        label.pack()

        self.fig, self.ax = plt.subplots(figsize=(8, 8))
        self.ax.set_title("Click to Drop Object")

        self.cid = self.fig.canvas.mpl_connect("button_press_event", self.onclick)

        plt.show()

        self.root.mainloop()

    def onclick(self, event):
        if event.xdata is None:
            return

        start = [event.xdata, event.ydata]

        self.ax.clear()

        traj = run_sim(start, self.selected_object.get())

        # Plot trajectories
        for p in range(traj.shape[0]):
            self.ax.plot(traj[p, :, 0], traj[p, :, 1], linestyle="dashed", alpha=0.1)

        # Mean track
        mean = traj.mean(axis=0)
        self.ax.plot(mean[:, 0], mean[:, 1], linewidth=3, color="black")

        # Heatmap
        plot_heatmap(traj)

        # Final vector arrow
        vec = mean[-1] - mean[-2]
        self.ax.arrow(
            mean[-2, 0],
            mean[-2, 1],
            vec[0],
            vec[1],
            head_width=500,
            color="black",
        )

        self.ax.set_title(f"Drift: {self.selected_object.get()}")
        self.ax.set_aspect("equal")
        self.ax.grid()

        self.fig.canvas.draw()


# ==============================
# RUN APP
# ==============================


if __name__ == "__main__":
    DriftApp()

