import express from "express";
// import { getUser } from '../controller/getDataController.js';
import {
  createUser,
  deleteUser,
  getUser,
  getclientUser,
  getUsersCount,
  updateUser,
  getUserById,
  updateProfile,
} from "../controller/userController.js";
import { verifyToken } from "../middlewares/authMiddleware.js";

const userRouter = express.Router();

userRouter.get("/", verifyToken, getUser);
userRouter.get("/client", verifyToken, getclientUser);
userRouter.get("/count", verifyToken, getUsersCount);
userRouter.get("/:id", getUserById);
userRouter.post("/", verifyToken, createUser);
userRouter.post("/:id", verifyToken, updateUser);
userRouter.delete("/:id", verifyToken, deleteUser);
userRouter.patch("/update-profile",verifyToken, updateProfile);
export default userRouter;
